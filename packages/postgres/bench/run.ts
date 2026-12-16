// Benchmarks of the write path and the sealer, on a real Postgres:
//
//   BENCH_URL=postgres://... node bench/run.ts
//
// Needs the package built (`pnpm build`). Prints a Markdown table.
import { randomUUID } from 'node:crypto';
import { migrate, postgresAdapter } from '@auditeur/postgres';
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { pgAdapter, pgDriver } from '@auditeur/postgres/pg';
import { auditeur, canonicalize, defineEvent, generateKek, sha256Hex } from 'auditeur';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres';
import pg from 'pg';
import * as z from 'zod';
import type { NewEntry } from 'auditeur';
import type { ClientBase } from 'pg';

const url = process.env.BENCH_URL ?? 'postgres://auditeur:auditeur@localhost:54318/auditeur';
const schema = `bench_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const kek = generateKek();
const pool = new pg.Pool({ connectionString: url, max: 20 });
const results: string[][] = [];

const RoleChanged = defineEvent('member.role_changed', {
  target: 'member',
  affectedUser: 'required',
  changes: z.object({ role: z.string() }),
  metadata: z.object({ ticket: z.string() }),
});

function percentile(samples: number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function ms(value: number): string {
  return `${value.toFixed(2)} ms`;
}

function instance(sealing: 'deferred' | 'inline') {
  return auditeur({
    database: pgAdapter(pool, { schema }),
    events: { RoleChanged },
    keys: { kek },
    sealing,
  });
}

async function transaction(fn: (client: ClientBase) => Promise<void>): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query('begin');
    await fn(client);
    await client.query('commit');
  } finally {
    client.release();
  }
}

function changeRole(audit: ReturnType<typeof instance>, tenantId: string, i: number) {
  return (client: ClientBase) =>
    audit.context.run(
      {
        tenantId,
        actor: {
          type: 'user',
          user: { id: `usr_${i % 50}`, email: `user${i % 50}@example.com`, name: 'Ada' },
        },
        origin: { ip: '203.0.113.7', userAgent: 'bench' },
      },
      async () => {
        await client.query(`update ${schema}.bench_members set role = $1 where id = $2`, [
          'admin',
          i % 100,
        ]);
        await audit.log.RoleChanged({
          tx: client,
          target: { id: `mem_${i % 100}`, name: 'Member' },
          affectedUser: {
            id: `usr_${(i + 1) % 50}`,
            email: `user${(i + 1) % 50}@example.com`,
            name: 'Bo',
          },
          changes: { before: { role: 'viewer' }, after: { role: 'admin' } },
          metadata: { ticket: 'SUP-1' },
        });
      },
    );
}

/** Business transactions with and without an audit entry, one at a time. */
async function writeLatency(): Promise<void> {
  const audit = instance('deferred');
  const count = 2000;
  const plain: number[] = [];
  const audited: number[] = [];

  for (let i = 0; i < 300; i++) await transaction(changeRole(audit, 'tenant_warmup', i));

  for (let i = 0; i < count; i++) {
    let start = performance.now();

    await transaction((client) =>
      client
        .query(`update ${schema}.bench_members set role = $1 where id = $2`, ['admin', i % 100])
        .then(() => undefined),
    );
    plain.push(performance.now() - start);

    start = performance.now();
    await transaction(changeRole(audit, 'tenant_latency', i));
    audited.push(performance.now() - start);
  }

  results.push(
    [
      'Business transaction, no audit (p50 / p95)',
      `${ms(percentile(plain, 50))} / ${ms(percentile(plain, 95))}`,
    ],
    [
      'Same, with one entry, deferred (p50 / p95)',
      `${ms(percentile(audited, 50))} / ${ms(percentile(audited, 95))}`,
    ],
    [
      'Added by the entry (p50 / p95)',
      `${ms(percentile(audited, 50) - percentile(plain, 50))} / ${ms(percentile(audited, 95) - percentile(plain, 95))}`,
    ],
  );
}

interface Executes {
  execute(query: ReturnType<typeof sql.raw>): PromiseLike<unknown>;
}

/** The same on Drizzle's own driver, whose raw queries cannot be named prepared statements. */
async function writeLatencyDrizzle(): Promise<void> {
  const db = drizzle({ connection: { url, max: 4 } });
  const audit = auditeur({
    database: drizzleAdapter(db, { schema }),
    events: { RoleChanged },
    keys: { kek },
  });
  const plain: number[] = [];
  const audited: number[] = [];

  function update(tx: Executes, i: number) {
    return tx.execute(
      sql.raw(`update ${schema}.bench_members set role = 'admin' where id = ${i % 100}`),
    );
  }

  async function round(i: number, withEntry: boolean): Promise<number> {
    const start = performance.now();

    await db.transaction(async (tx) => {
      await update(tx, i);

      if (!withEntry) return;

      await audit.context.run(
        {
          tenantId: 'tenant_drizzle',
          actor: {
            type: 'user',
            user: { id: `usr_${i % 50}`, email: `user${i % 50}@example.com`, name: 'Ada' },
          },
          origin: { ip: '203.0.113.7', userAgent: 'bench' },
        },
        () =>
          audit.log.RoleChanged({
            tx,
            target: { id: `mem_${i % 100}`, name: 'Member' },
            affectedUser: {
              id: `usr_${(i + 1) % 50}`,
              email: `user${(i + 1) % 50}@example.com`,
              name: 'Bo',
            },
            changes: { before: { role: 'viewer' }, after: { role: 'admin' } },
            metadata: { ticket: 'SUP-1' },
          }),
      );
    });

    return performance.now() - start;
  }

  try {
    for (let i = 0; i < 300; i++) await round(i, true);

    for (let i = 0; i < 2000; i++) {
      plain.push(await round(i, false));
      audited.push(await round(i, true));
    }
  } finally {
    await db.$client.end();
  }

  results.push([
    'Added by the entry, Drizzle driver (p50 / p95)',
    `${ms(percentile(audited, 50) - percentile(plain, 50))} / ${ms(percentile(audited, 95) - percentile(plain, 95))}`,
  ]);
}

/** Seals a backlog of one tenant's entries. */
async function sealerThroughput(): Promise<void> {
  const adapter = postgresAdapter(pgDriver(pool), { schema });
  const tenantId = 'tenant_sealer';
  const total = 50_000;

  for (let done = 0; done < total; done += 1000) {
    const rows: NewEntry[] = [];

    for (let i = 0; i < 1000; i++) {
      const id = `bench_${done + i}_${randomUUID().slice(0, 8)}`;
      const text = canonicalize({ format: 1, id, tenantId, action: 'bench.written' });

      rows.push({
        tenantId,
        id,
        format: 1,
        body: new TextEncoder().encode(text),
        bodyHash: await sha256Hex(text),
        index: {
          action: 'bench.written',
          actorType: 'system',
          actorId: null,
          affectedUserId: null,
          targetType: null,
          targetId: null,
          outcome: 'allowed',
          changedFields: [],
          requestId: null,
          callId: null,
          agentId: null,
          agentName: null,
          country: null,
          occurredAt: null,
          idempotencyKey: null,
          tier: null,
        },
        subjects: [],
        directory: [],
      });
    }

    await adapter.insert(null, rows);
  }

  const start = performance.now();
  let sealed = 0;

  for (;;) {
    const result = await adapter.seal(tenantId, { limit: 5000 });

    if (result.sealed === 0) break;

    sealed += result.sealed;
  }

  const seconds = (performance.now() - start) / 1000;

  results.push([
    'Sealer, one tenant (batches of 5000)',
    `${Math.round(sealed / seconds)} entries/s`,
  ]);
}

/** 8 writers on one tenant for 10 s. */
async function concurrentThroughput(sealing: 'deferred' | 'inline'): Promise<void> {
  const audit = instance(sealing);
  const deadline = Date.now() + 10_000;
  let written = 0;

  await Promise.all(
    Array.from({ length: 8 }, async (_, writer) => {
      for (let i = writer * 1_000_000; Date.now() < deadline; i++) {
        await transaction(changeRole(audit, `tenant_${sealing}`, i));
        written += 1;
      }
    }),
  );

  results.push([`8 writers, one tenant, ${sealing}`, `${Math.round(written / 10)} entries/s`]);
}

await migrate(pgDriver(pool), { schema });
await pool.query(`create table ${schema}.bench_members (id int primary key, role text not null)`);
await pool.query(
  `insert into ${schema}.bench_members select i, 'viewer' from generate_series(0, 99) as i`,
);

try {
  await writeLatency();
  await writeLatencyDrizzle();
  await sealerThroughput();
  await concurrentThroughput('deferred');
  await concurrentThroughput('inline');
} finally {
  await pool.query(`drop schema ${schema} cascade`);
  await pool.end();
}

const server = new URL(url);

console.log(`Postgres at ${server.host}, Node ${process.version}\n`);
console.log('| Measure | Result |\n|---|---|');

for (const [measure, result] of results) console.log(`| ${measure} | ${result} |`);
