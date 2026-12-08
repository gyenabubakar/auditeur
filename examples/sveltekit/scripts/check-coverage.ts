// Fails (exit 1) when an event the app's pack needs has no entry in the last 90 days: a call
// site was likely removed. Run it in CI after the end-to-end tests, against their database.
// It builds its own instance, as `audit.ts` reads SvelteKit's env modules, which only load
// inside SvelteKit.
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur, generateKek } from 'auditeur';
import { drizzle } from 'drizzle-orm/postgres';
import { accessPack, EVENTS } from '#lib/server/audit/events.ts';

const db = drizzle(process.env.DATABASE_URL!);

const audit = auditeur({
  database: drizzleAdapter(db),
  events: EVENTS,
  // Coverage reads no personal data, so no key is ever used.
  keys: { kek: generateKek() },
  retention: { tiers: { standard: '2y' }, default: 'standard' },
  packs: [accessPack],
});

try {
  const report = await audit.coverage();

  for (const finding of report.findings) {
    console.log(`${finding.level.padEnd(7)} ${finding.check.padEnd(11)} ${finding.message}`);
  }

  process.exitCode = report.ok ? 0 : 1;
} finally {
  await db.$client.end();
}
