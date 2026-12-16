// How long verify() takes on a long chain, with a signed checkpoint every 1000 entries:
//
//   BENCH_URL=postgres://... BENCH_ENTRIES=1000000 node bench/verify.ts
//
// Needs the packages built (`pnpm build`). Writes the chain straight into the tables, since
// writing a million entries through log() would only measure the write path again.
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { migrate, postgresAdapter } from '@auditeur/postgres';
import { pgDriver } from '@auditeur/postgres/pg';
import { canonicalize, DEFAULT_CHECKPOINTS, importVerifyingKey, verifyChain } from 'auditeur';
import pg from 'pg';

const url = process.env.BENCH_URL ?? 'postgres://auditeur:auditeur@localhost:54318/auditeur';
const count = Number(process.env.BENCH_ENTRIES ?? 1_000_000);
const schema = `bench_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const tenantId = 'tenant_bench';
const pool = new pg.Pool({ connectionString: url, max: 4 });
const keys = generateKeyPairSync('ed25519');
const keyId = 'sig_bench';
const start = Date.parse('2026-01-01T00:00:00.000Z');
const BATCH = 5000;

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

interface Rows {
  ids: string[];
  times: string[];
  bodies: string[];
  bodyHashes: string[];
  prevHashes: (string | null)[];
  hashes: string[];
}

function emptyRows(): Rows {
  return { ids: [], times: [], bodies: [], bodyHashes: [], prevHashes: [], hashes: [] };
}

async function write(rows: Rows, firstSequence: number): Promise<void> {
  await pool.query(
    `insert into ${schema}.auditeur_events (tenant_id, recorded_at, id, format, body, body_hash,
       action, actor_type, outcome, changed_fields)
     select $1, t::timestamptz, i, 1, convert_to(b, 'UTF8'), decode(h, 'hex'),
       'bench.row_written', 'system', 'allowed', '{}'
     from unnest($2::text[], $3::text[], $4::text[], $5::text[]) as x(i, t, b, h)`,
    [tenantId, rows.ids, rows.times, rows.bodies, rows.bodyHashes],
  );
  await pool.query(
    `insert into ${schema}.auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash, sealed_at)
     select $1, $2::bigint + n - 1, i, decode(p, 'hex'), decode(h, 'hex'), now()
     from unnest($3::text[], $4::text[], $5::text[]) with ordinality as x(i, p, h, n)`,
    [tenantId, firstSequence, rows.ids, rows.prevHashes, rows.hashes],
  );
}

async function checkpoint(sequence: number, headHash: string): Promise<void> {
  const createdAt = new Date(start + sequence).toISOString();
  const payload = canonicalize({
    kind: 'auditeur.checkpoint',
    v: 1,
    tenantId,
    sequence,
    headHash,
    createdAt,
    keyId,
  });
  const signature = sign(null, Buffer.from(payload), keys.privateKey).toString('base64');

  await pool.query(
    `insert into ${schema}.auditeur_checkpoints values ($1, $2, decode($3, 'hex'), $4, $5, decode($6, 'base64'))`,
    [tenantId, sequence, headHash, createdAt, keyId, signature],
  );
}

await migrate(pgDriver(pool), { schema });

const writeStart = performance.now();
let prevHash: string | null = null;
let rows = emptyRows();

for (let sequence = 1; sequence <= count; sequence++) {
  const id = `E${String(sequence).padStart(25, '0')}`;
  const recordedAt = new Date(start + sequence).toISOString();
  const body = canonicalize({
    format: 1,
    id,
    tenantId,
    action: 'bench.row_written',
    actor: { type: 'system', name: 'bench' },
    target: null,
    affectedUser: null,
    outcome: 'allowed',
    changes: null,
    origin: null,
    requestId: null,
    callId: null,
    occurredAt: null,
    idempotencyKey: null,
    tier: null,
  });
  const bodyHash = sha256(body);
  const hash = sha256(
    canonicalize({ format: 1, tenantId, sequence, eventId: id, recordedAt, bodyHash, prevHash }),
  );

  rows.ids.push(id);
  rows.times.push(recordedAt);
  rows.bodies.push(body);

  rows.bodyHashes.push(bodyHash);
  rows.prevHashes.push(prevHash);
  rows.hashes.push(hash);

  prevHash = hash;

  if (sequence % DEFAULT_CHECKPOINTS.every === 0 || sequence === count) {
    if (rows.ids.length >= BATCH || sequence === count) {
      await write(rows, sequence - rows.ids.length + 1);
      rows = emptyRows();
    }

    await checkpoint(sequence, hash);
  }
}

await pool.query(`insert into ${schema}.auditeur_chain_heads values ($1, $2, decode($3, 'hex'))`, [
  tenantId,
  count,
  prevHash,
]);

const written = (performance.now() - writeStart) / 1000;
const publicX = keys.publicKey.export({ format: 'jwk' }).x!;
const verifier = await importVerifyingKey(keyId, publicX);
const verifyStart = performance.now();
const report = await verifyChain(
  postgresAdapter(pgDriver(pool), { schema }),
  { tenantId },
  { keys: new Map([[keyId, verifier]]), anchors: [], policy: DEFAULT_CHECKPOINTS },
);
const seconds = (performance.now() - verifyStart) / 1000;

console.log(
  `Wrote ${count} entries and ${Math.ceil(count / 1000)} checkpoints in ${written.toFixed(1)} s.`,
);
console.log(
  `verify(): ${report.ok ? 'ok' : 'NOT ok'}, ${report.checked} entries and ${report.checkpoints} checkpoints in ${seconds.toFixed(1)} s (${Math.round(report.checked / seconds)} entries/s).`,
);

if (!report.ok) console.log(JSON.stringify(report.problems.slice(0, 5)));

if (process.env.BENCH_KEEP === '1') console.log(`Kept schema ${schema}`);
else await pool.query(`drop schema ${schema} cascade`);

await pool.end();
