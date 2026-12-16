import { questionIn, toDTOPage } from 'auditeur';
import { ApiKeyRevoked } from 'auditeur/events/api-keys';
import { AuthLoginFailed } from 'auditeur/events/auth';
import { DataExported } from 'auditeur/events/data';
import { MemberRemoved, MemberRoleUpdated } from 'auditeur/events/members';
import { WorkspaceSettingsUpdated } from 'auditeur/events/workspace';
import {
  createTestAudit,
  FIXTURE_EVENTS,
  FIXTURE_QUESTIONS,
  FIXTURE_TENANT,
  writeFixture,
} from 'auditeur/testing';
import type { AuditEntryDTO, AuditSource } from 'auditeur';

/**
 * The catalog event of each fixture action: its labels for all six, and its sentences where
 * they read only what the fixture writes. `data.exported` and `auth.login_failed` read
 * metadata the fixture leaves out, so those two show "actor — label".
 */
const CATALOG = [
  { event: MemberRoleUpdated, sentences: true },
  { event: MemberRemoved, sentences: true },
  { event: ApiKeyRevoked, sentences: true },
  { event: WorkspaceSettingsUpdated, sentences: true },
  { event: DataExported, sentences: false },
  { event: AuthLoginFailed, sentences: false },
];

const events = Object.fromEntries(
  Object.entries(FIXTURE_EVENTS).map(([name, fixture]) => {
    const twin = CATALOG.find(({ event }) => event.action === fixture.action);

    if (twin === undefined) return [name, fixture];

    const describe = Object.fromEntries(
      Object.entries(twin.event.options.describe).map(([locale, render]) => [
        locale,
        (entry: never) => render(entry),
      ]),
    );

    // The twin's sentences are typed for the catalog event's input, which matches the fixture's.
    return [
      name,
      fixture.extend({
        label: twin.event.options.label,
        ...(twin.sentences ? { describe } : {}),
      } as never),
    ];
  }),
) as typeof FIXTURE_EVENTS;

/**
 * A source over Auditeur's fixture, in memory, in the browser: real queries, real
 * descriptions in every language, real exports. The fixture's questions are its presets.
 */
export async function fixtureSource(): Promise<AuditSource> {
  const audit = createTestAudit({ events });

  await writeFixture(audit);

  return {
    query: async (input) => toDTOPage(await audit.query({ tenantId: FIXTURE_TENANT, ...input })),
    export: (input) => audit.exportStream({ tenantId: FIXTURE_TENANT, ...input }),
    presets: async ({ locale }) =>
      FIXTURE_QUESTIONS.map((question) => ({
        question: questionIn(question, locale),
        filter: question.filter,
      })),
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
