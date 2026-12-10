import { toDTOPage } from 'auditeur';
import {
  createTestAudit,
  FIXTURE_EVENTS,
  FIXTURE_QUESTIONS,
  FIXTURE_TENANT,
  writeFixture,
} from 'auditeur/testing';
import type { AuditSource } from 'auditeur';

/** Every entry of `count` copies of the fixture, for long lists. */
interface FixtureSourceOptions {
  copies?: number;
}

/**
 * A source over Auditeur's fixture, in memory, in the browser: real queries, real
 * descriptions, real exports. The fixture's questions are its presets.
 */
export async function fixtureSource(options: FixtureSourceOptions = {}): Promise<AuditSource> {
  const audit = createTestAudit({ events: FIXTURE_EVENTS });

  for (let copy = 0; copy < (options.copies ?? 1); copy++) await writeFixture(audit);

  return {
    query: async (input) => toDTOPage(await audit.query({ tenantId: FIXTURE_TENANT, ...input })),
    export: (input) => audit.exportStream({ tenantId: FIXTURE_TENANT, ...input }),
    presets: async () => FIXTURE_QUESTIONS.map(({ question, filter }) => ({ question, filter })),
  };
}
