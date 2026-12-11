// Purge speed: a year of entries, 1 million a month in monthly partitions, all past retention.
//
//   node bench/purge.ts
//
// Needs the packages built (`pnpm build`) and a Postgres with room on disk, as bench/query.ts:
// The /docs/postgres/performance/ page has the `docker run` for the default BENCH_URL. The entries are
// made in SQL, sealed, each with one subject reference; only what purge reads matters here.
import { randomUUID } from 'node:crypto';
import { migrate, postgresAdapter } from '@auditeur/postgres';
import { pgDriver } from '@auditeur/postgres/pg';
import { auditeur, generateKek, generateSigningKey } from 'auditeur';
import pg from 'pg';

const url = process.env.BENCH_URL ?? 'postgres://auditeur:auditeur@localhost:54400/auditeur';
const perMonth = Number(process.env.BENCH_PER_MONTH ?? 1_000_000);
const schema = `bench_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const pool = new pg.Pool({ connectionString: url, max: 4 });
const TENANT = 'tenant_big';

await migrate(pgDriver(pool), { schema, partition: 'monthly' });

const writeStart = performance.now();
// The load skips the triggers: the one-id-per-tenant check would probe every partition for each
// of the million rows a month. Only the purge is measured. Needs a superuser, as in Docker.
const loader = await pool.connect();

await loader.query('set session_replication_role = replica');

for (let month = 0; month < 12; month++) {
  const from = new Date(Date.UTC(2025, month, 1));
  const to = new Date(Date.UTC(2025, month + 1, 1));
  const name = `${schema}.auditeur_events_2025_${String(month + 1).padStart(2, '0')}`;
  const first = month * perMonth;
  const span = to.getTime() - from.getTime();

  await loader.query(
    `create table ${name} partition of ${schema}.auditeur_events
     for values from ('${from.toISOString()}') to ('${to.toISOString()}')`,
  );
  await loader.query(
    `insert into ${schema}.auditeur_events (tenant_id, recorded_at, id, format, body, body_hash,
       action, actor_type, actor_id, outcome, changed_fields)
     select $1, to_timestamp(($2::bigint + (i - $3::bigint) * $4::bigint / $5::bigint) / 1000.0),
       lpad(i::text, 26, '0'), 1, '\\x00', '\\x00', 'bench.written', 'user', 'usr_' || (i % 5000),
       'allowed', '{}'
     from generate_series($3::bigint, $3::bigint + $5::bigint - 1) as i`,
    [TENANT, from.getTime(), first, span, perMonth],
  );
  await loader.query(
    `insert into ${schema}.auditeur_seals (tenant_id, sequence, event_id, prev_hash, hash)
     select $1, i + 1, lpad(i::text, 26, '0'), case when i = 0 then null else '\\x00'::bytea end,
       '\\x00'
     from generate_series($2::bigint, $2::bigint + $3::bigint - 1) as i`,
    [TENANT, first, perMonth],
  );
  await loader.query(
    `insert into ${schema}.auditeur_subject_refs (tenant_id, event_id, subject_id, role)
     select $1, lpad(i::text, 26, '0'), 'usr_' || (i % 5000), 'actor'
     from generate_series($2::bigint, $2::bigint + $3::bigint - 1) as i`,
    [TENANT, first, perMonth],
  );
}

await loader.query('reset session_replication_role');
loader.release();
await pool.query(`analyze ${schema}.auditeur_events`);
await pool.query(`analyze ${schema}.auditeur_seals`);
await pool.query(`analyze ${schema}.auditeur_subject_refs`);

const written = (performance.now() - writeStart) / 1000;
const total = 12 * perMonth;

// To time the purge's steps by hand: load, print the schema, and stop.
if (process.env.BENCH_LOAD_ONLY === '1') {
  console.log(`Loaded ${total} entries in ${written.toFixed(0)} s into ${schema}`);
  await pool.end();
  process.exit(0);
}

const audit = auditeur({
  database: postgresAdapter(pgDriver(pool), { schema }),
  events: [],
  keys: { kek: generateKek() },
  signing: { current: { keyId: 'sig_bench', privateKey: await generateSigningKey() } },
  retention: { tiers: { standard: '90d' }, default: 'standard' },
});

// The purge (entries deleted, record signed) and its cleanup (references and keys) are timed
// apart: the cleanup runs after, in small transactions, and blocks nothing.
const started = performance.now();
const report = await audit.purge({ tenantId: TENANT, limit: total, cleanUp: false });
const took = (performance.now() - started) / 1000;
const cleanStarted = performance.now();

await audit.cleanUpPurges({ tenantId: TENANT });

const cleanTook = (performance.now() - cleanStarted) / 1000;
const left = await pool.query(
  `select (select count(*) from ${schema}.auditeur_events where tenant_id = $1)::int as entries,
     (select count(*) from ${schema}.auditeur_subject_refs where tenant_id = $1)::int as refs`,
  [TENANT],
);

console.log(`Wrote ${total} entries in ${written.toFixed(0)} s.`);
console.log(
  `Purged ${report.tiers[0]!.deleted} in ${took.toFixed(1)} s; cleaned up in ${cleanTook.toFixed(1)} s.`,
);
console.log(
  `Left: ${left.rows[0].entries} entries (the purge's own), ${left.rows[0].refs} subject references.`,
);

if (process.env.BENCH_KEEP === '1') console.log(`Kept schema ${schema}`);
else await pool.query(`drop schema ${schema} cascade`);

await pool.end();
