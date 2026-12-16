// Runs the nightly job with Auditeur's dev check in `throw` mode. The job changes members with
// no audit entry, so the check refuses its commit: this exits 0 when the check catches it, and
// 1 if the job commits unnoticed. Nothing is changed either way.
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { AuditError, auditeur, generateKek } from 'auditeur';
import { drizzle } from 'drizzle-orm/postgres';
import { AUDITED_TABLES, EVENTS } from '#lib/server/audit/events.ts';
import { resetEditors } from '#lib/server/jobs/reset-editors.ts';

const db = drizzle(process.env.DATABASE_URL!);

auditeur({
  database: drizzleAdapter(db),
  events: EVENTS,
  // The job writes no entry, so no key is ever used.
  keys: { kek: generateKek() },
  dev: { auditedTables: AUDITED_TABLES, onMissing: 'throw' },
});

try {
  const reset = await resetEditors(db);

  console.error(`The check missed the job, which reset ${reset} editors with no audit entry.`);
  process.exitCode = 1;
} catch (error) {
  if (!(error instanceof AuditError)) throw error;

  console.log(`The check caught the job, and nothing committed:\n${error.message}`);
} finally {
  await db.$client.end();
}
