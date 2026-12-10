import { toDTOPage } from 'auditeur';
import {
  createTestAudit,
  FIXTURE_EVENTS,
  FIXTURE_QUESTIONS,
  FIXTURE_TENANT,
  writeFixture,
} from 'auditeur/testing';
import type { AuditEntryDTO, AuditSource } from 'auditeur';

/**
 * A source over Auditeur's fixture, in memory, in the browser: real queries, real
 * descriptions, real exports. The fixture's questions are its presets.
 */
export async function fixtureSource(): Promise<AuditSource> {
  const audit = createTestAudit({ events: FIXTURE_EVENTS });

  await writeFixture(audit);

  return {
    query: async (input) => toDTOPage(await audit.query({ tenantId: FIXTURE_TENANT, ...input })),
    export: (input) => audit.exportStream({ tenantId: FIXTURE_TENANT, ...input }),
    presets: async () => FIXTURE_QUESTIONS.map(({ question, filter }) => ({ question, filter })),
  };
}

/** A source that returns `count` entries in one page: copies of a fixture entry. */
export async function longSource(count: number): Promise<AuditSource> {
  const page = await (await fixtureSource()).query({ filter: {}, limit: 1 });
  const sample = page.entries[0] as AuditEntryDTO;
  const entries = Array.from({ length: count }, (_, index): AuditEntryDTO => ({
    ...sample,
    id: `entry_${index}`,
  }));

  return { query: async () => ({ entries, nextCursor: null }) };
}

/** `count` copies of a fixture entry, a page at a time. Set `failing` to make queries throw. */
export async function pagedSource(count: number): Promise<AuditSource & { failing: boolean }> {
  const all = (await (await longSource(count)).query({ filter: {}, limit: count })).entries;
  const source = {
    failing: false,
    query: async ({ cursor, limit }: Parameters<AuditSource['query']>[0]) => {
      if (source.failing) throw new Error('The connection timed out.');

      const start = Number(cursor ?? 0);
      const end = start + limit;

      return { entries: all.slice(start, end), nextCursor: end < count ? String(end) : null };
    },
  };

  return source;
}

/** Sources for the states a screen can be in. */
export const stateSources = {
  loading: { query: () => new Promise(() => {}) } satisfies AuditSource,
  empty: { query: async () => ({ entries: [], nextCursor: null }) } satisfies AuditSource,
  failing: {
    query: async () => {
      throw new Error('You may not read this audit log.');
    },
  } satisfies AuditSource,
};
