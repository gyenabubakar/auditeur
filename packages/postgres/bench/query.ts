// Query speed on a large table: 10 million entries, one tenant holding half of them.
//
//   node bench/query.ts
//
// Needs the packages built (`pnpm build`) and a Postgres with room on disk: the test servers in
// compose.yaml keep their data in memory, too small for this. The /docs/postgres/performance/ page has
// the `docker run` for the default BENCH_URL. The entries are made in SQL, with
// small bodies: only the search columns matter to these queries.
import { randomUUID } from 'node:crypto';
import { migrate, postgresAdapter } from '@auditeur/postgres';
import { pgDriver } from '@auditeur/postgres/pg';
import pg from 'pg';
import type { AdapterQuery } from 'auditeur';

const url = process.env.BENCH_URL ?? 'postgres://auditeur:auditeur@localhost:54400/auditeur';
const count = Number(process.env.BENCH_ENTRIES ?? 10_000_000);
const schema = `bench_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const pool = new pg.Pool({ connectionString: url, max: 4 });
const BATCH = 1_000_000;
const RUNS = 200;
// Spread over 2025 and 2026: about 13.7 thousand entries a day in the big tenant.
const SPAN_MS = 2 * 365 * 24 * 60 * 60_000;
const START = Date.parse('2025-01-01T00:00:00.000Z');
const ACTIONS = Array.from({ length: 20 }, (_, index) => `area${index % 5}.thing${index}_updated`);

function percentile(samples: number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

await migrate(pgDriver(pool), { schema });

const writeStart = performance.now();

for (let first = 0; first < count; first += BATCH) {
  const last = Math.min(count, first + BATCH) - 1;

  // Even rows go to the big tenant; the others spread over 100 small ones.
  await pool.query(
    `insert into ${schema}.auditeur_events (tenant_id, recorded_at, id, format, body, body_hash,
       action, actor_type, actor_id, outcome, changed_fields)
     select case when i % 2 = 0 then 'tenant_big' else 'tenant_' || (i % 100) end,
       to_timestamp(($3::bigint + (i::bigint * $4::bigint / $5::bigint)) / 1000.0),
       lpad(i::text, 26, '0'), 1, '\\x00', '\\x00',
       ($6::text[])[1 + i % 20], 'user', 'usr_' || (i % 5000),
       case when i % 10 = 0 then 'denied' else 'allowed' end,
       case when i % 3 = 0 then '{role}'::text[] else '{}'::text[] end
     from generate_series($1::bigint, $2::bigint) as i`,
    [first, last, START, SPAN_MS, count, ACTIONS],
  );
}

await pool.query(`analyze ${schema}.auditeur_events`);

const written = (performance.now() - writeStart) / 1000;
const adapter = postgresAdapter(pgDriver(pool), { schema });

/** A random month of 2025 or 2026, as a created: range. */
function randomMonth(): { gte: string; lt: string } {
  const month = Math.floor(Math.random() * 24);
  const start = new Date(Date.UTC(2025, month, 1));
  const end = new Date(Date.UTC(2025, month + 1, 1));

  return { gte: start.toISOString(), lt: end.toISOString() };
}

const CASES: Record<string, () => AdapterQuery['filter']> = {
  'tenant + created (month) + action': () => ({
    created: [randomMonth()],
    action: [ACTIONS[Math.floor(Math.random() * 20)]!],
  }),
  'tenant + created (month) + action category (area3.*)': () => ({
    created: [randomMonth()],
    action: ['area3.*'],
  }),
  'tenant + actor': () => ({ actor: [`usr_${Math.floor(Math.random() * 2500) * 2}`] }),
  'tenant + outcome:denied + created (month)': () => ({
    outcome: ['denied'],
    created: [randomMonth()],
  }),
  'tenant, newest first, no filter': () => ({}),
};

const rows: string[] = [];

for (const [name, filterOf] of Object.entries(CASES)) {
  const samples: number[] = [];

  for (let run = 0; run < RUNS; run++) {
    const started = performance.now();

    await adapter.query('tenant_big', {
      filter: filterOf(),
      order: 'newest',
      limit: 50,
      after: null,
    });
    samples.push(performance.now() - started);
  }

  rows.push(
    `| ${name} | ${percentile(samples, 50).toFixed(1)} ms | ${percentile(samples, 95).toFixed(1)} ms |`,
  );
}

console.log(`Wrote ${count} entries in ${written.toFixed(0)} s. Pages of 50, ${RUNS} runs each:\n`);
console.log('| Query | p50 | p95 |\n|---|---|---|');
console.log(rows.join('\n'));

if (process.env.BENCH_KEEP === '1') console.log(`\nKept schema ${schema}`);
else await pool.query(`drop schema ${schema} cascade`);

await pool.end();
