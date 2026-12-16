// The chaos test: writers and sealers run against Postgres while their processes are killed
// at random and their connections are cut. At the end, every tenant's chain must be whole.
//
//   CHAOS_URL=postgres://... node chaos/run.ts [seconds]
//
// Needs the package built (`pnpm build`), because the processes run it as an app would.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate, postgresAdapter } from '@auditeur/postgres';
import { pgDriver } from '@auditeur/postgres/pg';
import { generateKek, sealHash, sha256Hex } from 'auditeur';
import pg from 'pg';
import type { ChildProcess } from 'node:child_process';
import { pick, TENANTS } from './shared.ts';

const url = process.env.CHAOS_URL ?? 'postgres://auditeur:auditeur@localhost:54318/auditeur';
const seconds = Number(process.argv[2] ?? 30);
const schema = `chaos_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const kek = generateKek();
const admin = new pg.Pool({ connectionString: url, max: 2 });

admin.on('error', () => undefined);

interface Role {
  script: string;
  args: string[];
}

const ROLES: Role[] = [
  { script: 'writer.ts', args: ['deferred'] },
  { script: 'writer.ts', args: ['deferred'] },
  { script: 'writer.ts', args: ['deferred'] },
  { script: 'writer.ts', args: ['inline'] },
  { script: 'sealer.ts', args: [] },
  { script: 'sealer.ts', args: [] },
];

function start(role: Role): ChildProcess {
  return spawn(
    process.execPath,
    [fileURLToPath(new URL(role.script, import.meta.url)), ...role.args],
    {
      env: { ...process.env, CHAOS_URL: url, CHAOS_SCHEMA: schema, CHAOS_KEK: kek },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
}

async function verify(): Promise<string[]> {
  const adapter = postgresAdapter(pgDriver(admin), { schema });

  for (;;) {
    const tenants = await adapter.pendingTenants({ limit: 100 });

    if (tenants.length === 0) break;

    for (const tenantId of tenants) await adapter.seal(tenantId, { limit: 5000 });
  }

  const failures: string[] = [];
  let total = 0;

  for (const tenantId of TENANTS) {
    const entries = await adapter.scan(tenantId, { limit: 1_000_000 });
    const bySequence = [...entries].sort(
      (a, b) => (a.seal?.sequence ?? 0) - (b.seal?.sequence ?? 0),
    );
    let prevHash: string | null = null;

    total += entries.length;

    for (const [index, entry] of bySequence.entries()) {
      if (entry.seal === null) {
        failures.push(`${tenantId}: ${entry.id} is not sealed`);
        continue;
      }

      const hash = await sealHash({
        tenantId,
        sequence: index + 1,
        eventId: entry.id,
        recordedAt: entry.recordedAt,
        bodyHash: entry.bodyHash,
        prevHash,
      });

      if (
        entry.seal.sequence !== index + 1 ||
        entry.seal.prevHash !== prevHash ||
        entry.seal.hash !== hash
      ) {
        failures.push(`${tenantId}: the chain breaks at sequence ${index + 1}`);
        break;
      }

      if ((await sha256Hex(entry.body)) !== entry.bodyHash) {
        failures.push(`${tenantId}: ${entry.id} has a body that does not match its hash`);
      }

      prevHash = hash;
    }
  }

  console.log(`Verified ${total} entries in ${TENANTS.length} tenants.`);

  return failures;
}

await migrate(pgDriver(admin), { schema });

const processes = ROLES.map(start);
const deadline = Date.now() + seconds * 1000;
let kills = 0;
let cuts = 0;

while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 800));

  if (Math.random() < 0.6) {
    const index = Math.floor(Math.random() * processes.length);

    processes[index]!.kill('SIGKILL');
    processes[index] = start(ROLES[index]!);
    kills += 1;
  } else {
    // Cut a random connection of the app, mid-query or mid-transaction.
    const { rows } = await admin.query(
      `select pid from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and query like $1`,
      [`%${schema}%`],
    );

    if (rows.length > 0) {
      await admin.query('select pg_terminate_backend($1)', [pick(rows).pid]);
      cuts += 1;
    }
  }
}

for (const child of processes) child.kill('SIGKILL');

console.log(`Ran ${seconds} s: killed ${kills} processes and cut ${cuts} connections.`);

const failures = await verify();

await admin.query(`drop schema ${schema} cascade`);
await admin.end();

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}

console.log('Every chain is whole.');
