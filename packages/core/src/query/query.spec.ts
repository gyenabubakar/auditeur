import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { MemberRoleUpdated, SupportNoteAdded } from '~/_test/events.ts';
import { createInstance } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { AuditPermissionError, AuditValidationError } from '~/errors.ts';
import { defineEvent, sensitive } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { AuditeurOptions } from '~/auditeur-types.ts';
import type { MemoryTx } from '~/memory/tx.ts';
import { d, toText } from './describe.ts';

const TENANT = 'tenant_acme';
const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' };
const CONTEXT = { tenantId: TENANT, actor: { type: 'user' as const, user: ZOE } };

const Renamed = defineEvent('workspace.renamed', {
  version: 2,
  target: 'workspace',
  changes: z.object({ title: z.string() }),
  upcast: {
    // Version 1 called the field `name`.
    1: (old) => {
      if (old.changes === null) return { ...old, changes: null };

      return {
        ...old,
        changes: {
          fields: old.changes.fields.map((field) => (field === 'name' ? 'title' : field)),
          before: { title: old.changes.before?.name ?? null },
          after: { title: old.changes.after?.name ?? null },
        },
      };
    },
  },
  label: { en: 'Workspace renamed', de: 'Workspace umbenannt' },
  describe: {
    en: (e) => d`${e.actor} renamed the workspace to ${e.changes?.after?.title}`,
    de: (e) => d`${e.actor} hat den Workspace in ${e.changes?.after?.title} umbenannt`,
  },
});

const NoteAdded = defineEvent('note.added', {
  standalone: true,
  metadata: z.object({ note: z.string() }),
  privacy: { 'metadata.note': sensitive() },
});

function setup(extra: Partial<Omit<AuditeurOptions<MemoryTx>, 'events'>> = {}) {
  let now = new Date('2026-03-01T00:00:00.000Z');
  const database = memoryAdapter({ clock: () => now });
  const audit = createInstance(
    {
      database,
      events: { MemberRoleUpdated, SupportNoteAdded, Renamed, NoteAdded },
      keys: { kek: TEST_KEK },
      ...extra,
    },
    true,
  );

  async function roleChange(memberId: string, email: string) {
    await audit.context.run(CONTEXT, () =>
      database.transaction((tx) =>
        audit.log.MemberRoleUpdated({
          tx,
          target: { id: memberId, name: 'Member' },
          affectedUser: { id: memberId, email, name: 'Member' },
          changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
        }),
      ),
    );
  }

  return {
    audit,
    database,
    roleChange,
    tick(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
}

function inContext<T>(t: ReturnType<typeof setup>, fn: () => Promise<T>): Promise<T> {
  return t.audit.context.run(CONTEXT, fn);
}

describe('audit.query()', () => {
  it('pages newest first with a cursor, and walks the chain in sequence order', async () => {
    const t = setup();

    for (const index of [1, 2, 3]) {
      await t.roleChange(`usr_m${index}`, `m${index}@example.com`);
      t.tick(1000);
    }

    const first = await inContext(t, () => t.audit.query({ filter: 'action:member.*', limit: 2 }));
    const second = await inContext(t, () =>
      t.audit.query({ filter: 'action:member.*', limit: 2, cursor: first.nextCursor }),
    );

    expect(first.entries.map((entry) => entry.target?.id)).toEqual(['usr_m3', 'usr_m2']);
    expect(second.entries.map((entry) => entry.target?.id)).toEqual(['usr_m1']);
    expect(second.nextCursor).toBeNull();

    await t.audit.seal();

    const walk = await inContext(t, () =>
      t.audit.query({ filter: 'action:member.*', order: 'sequence' }),
    );

    expect(walk.entries.map((entry) => entry.seal?.sequence)).toEqual([1, 2, 3]);
  });

  it('finds a person by email through the directory, without storing the email', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'Ada@Example.com');
    await t.roleChange('usr_bob', 'bob@example.com');

    const page = await inContext(t, () =>
      t.audit.query({ filter: 'affected_user:ada@example.com' }),
    );

    expect(page.entries.map((entry) => entry.affectedUser?.id)).toEqual(['usr_ada']);
    expect(
      (await inContext(t, () => t.audit.query({ filter: 'affected_user:nobody@example.com' })))
        .entries,
    ).toEqual([]);
  });

  it('masks what authorize says to, refuses what it denies, and keeps readers in their tenant', async () => {
    const t = setup({
      authorize: ({ reader }) => {
        if (
          reader?.actor !== undefined &&
          'user' in reader.actor &&
          reader.actor.user.id === 'usr_zoe'
        ) {
          return { allow: true, pii: 'mask' };
        }

        return { allow: false };
      },
    });

    await t.roleChange('usr_ada', 'ada@example.com');
    await inContext(t, () => t.audit.log.NoteAdded({ metadata: { note: 'called them' } }));

    const page = await inContext(t, () => t.audit.query());
    const role = page.entries.find((entry) => entry.action === 'member.role_updated')!;
    const note = page.entries.find((entry) => entry.action === 'note.added')!;

    expect(role.affectedUser?.email).toEqual({ $redacted: 'pii' });
    expect(note.metadata.note).toEqual({ $redacted: 'sensitive' });

    await expect(
      t.audit.context.run({ ...CONTEXT, actor: { type: 'system', name: 'job' } }, () =>
        t.audit.query(),
      ),
    ).rejects.toThrow(AuditPermissionError);
    await expect(inContext(t, () => t.audit.query({ tenantId: 'tenant_other' }))).rejects.toThrow(
      /crossTenant/,
    );
  });

  it('logs each read once per reader and filter per 10 minutes, however many pages', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'ada@example.com');
    await inContext(t, () => t.audit.query({ filter: 'outcome:allowed' }));
    await inContext(t, () => t.audit.query({ filter: 'outcome:allowed' }));
    await inContext(t, () => t.audit.query({ filter: 'outcome:denied' }));

    const viewed = t.database
      .entries()
      .filter((entry) => entry.index.action === 'audit_log.viewed');

    expect(viewed).toHaveLength(2);
    expect(viewed[0]!.index.actorId).toBe('usr_zoe');
  });

  it('logs an email in a filter as a keyed hash, never in clear', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'ada@example.com');
    await inContext(t, () => t.audit.query({ filter: 'affected_user:Ada@Example.com' }));
    await inContext(t, async () => {
      for await (const _line of t.audit.export({
        format: 'ndjson',
        filter: 'actor:usr_zoe affected_user:ada@example.com',
      }));
    });

    const bodies = t.database
      .entries()
      .filter((entry) => entry.index.action.startsWith('audit_log.'))
      .map((entry) => new TextDecoder().decode(entry.body));

    expect(bodies).toHaveLength(2);

    for (const body of bodies) {
      expect(body.toLowerCase()).not.toContain('ada@example.com');
    }

    const filters = bodies.map(
      (body) => (JSON.parse(body) as { metadata: { filter: string } }).metadata.filter,
    );

    expect(filters[0]).toMatch(/^affected_user:"?email:[0-9a-f]{16}"?$/);
    expect(filters[1]).toContain('actor:usr_zoe');
    expect(filters[1]).toContain(filters[0]!.replace('affected_user:', ''));
  });

  it('hides an email in any filter key, not only actor and affected_user', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'ada@example.com');
    await inContext(t, () => t.audit.query({ filter: 'target:ada@example.com' }));
    await inContext(t, async () => {
      for await (const _line of t.audit.export({
        format: 'ndjson',
        filter: 'request_id:ada@example.com',
      }));
    });

    const bodies = t.database
      .entries()
      .filter((entry) => entry.index.action.startsWith('audit_log.'))
      .map((entry) => new TextDecoder().decode(entry.body));

    expect(bodies).toHaveLength(2);

    for (const body of bodies) expect(body.toLowerCase()).not.toContain('ada@example.com');

    expect(bodies[0]).toMatch(/target:email:[0-9a-f]{16}/);
  });

  it('refuses a cursor that is not a time and an ID, and a cursor from the other order', async () => {
    const t = setup();
    function forge(position: unknown): string {
      return Buffer.from(JSON.stringify(position)).toString('base64url');
    }

    await t.roleChange('usr_ada', 'ada@example.com');

    for (const bad of [
      { t: 'not a date', i: 'x' },
      { t: '2026-03-01T00:00:00.000Z', i: '' },
      { t: 5, i: 'x' },
      { s: 1 },
    ]) {
      await expect(inContext(t, () => t.audit.query({ cursor: forge(bad) }))).rejects.toThrow(
        AuditValidationError,
      );
    }
  });

  it('writes an email in a filter as a keyed hash in the CSV too, like the export entry', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'ada@example.com');

    let csv = '';

    await inContext(t, async () => {
      for await (const chunk of t.audit.export({
        format: 'csv',
        filter: 'affected_user:ada@example.com',
      })) {
        csv += chunk;
      }
    });

    const exported = t.database
      .entries()
      .find((entry) => entry.index.action === 'audit_log.exported')!;
    const { filter } = (
      JSON.parse(new TextDecoder().decode(exported.body)) as {
        metadata: { filter: string };
      }
    ).metadata;

    expect(csv.split('\n')[0]).toBe(`# filter: ${filter}`);
    expect(csv.split('\n')[0]).toMatch(/email:[0-9a-f]{16}/);
    expect(csv.split('\n').slice(0, 3).join('\n')).not.toContain('ada@example.com');
  });

  it('upcasts old versions on read, and describes in the locale asked for, then English', async () => {
    const t = setup();
    // An entry written by version 1 of the event, before `name` became `title`.
    const OldRenamed = defineEvent('workspace.renamed', {
      target: 'workspace',
      changes: z.object({ name: z.string() }),
    });
    const old = createInstance(
      { database: t.database, events: { OldRenamed }, keys: { kek: TEST_KEK } },
      true,
    );

    await old.context.run(CONTEXT, () =>
      t.database.transaction((tx) =>
        old.log.OldRenamed({
          tx,
          target: { id: 'ws_1', name: 'Acme' },
          changes: diff({ name: 'Acme' }, { name: 'Acme Inc' }),
        }),
      ),
    );

    const [english] = (await inContext(t, () => t.audit.read.Renamed())).entries;
    const [german] = (await inContext(t, () => t.audit.read.Renamed({ locale: 'de' }))).entries;
    const [french] = (await inContext(t, () => t.audit.read.Renamed({ locale: 'fr' }))).entries;
    const [austrian] = (await inContext(t, () => t.audit.read.Renamed({ locale: 'de-AT' })))
      .entries;

    expect(english!.changes?.after?.title).toBe('Acme Inc');
    expect(english!.eventVersion).toBe(2);
    expect(toText(english!.description)).toBe('Zoë renamed the workspace to Acme Inc');
    expect(toText(german!.description)).toBe('Zoë hat den Workspace in Acme Inc umbenannt');
    expect(toText(french!.description)).toBe(toText(english!.description));

    expect(toText(austrian!.description)).toBe(toText(german!.description));
    expect([english, german, french, austrian].map((entry) => entry!.label)).toEqual([
      'Workspace renamed',
      'Workspace umbenannt',
      'Workspace renamed',
      'Workspace umbenannt',
    ]);
  });

  it('refuses an empty label', () => {
    expect(() => defineEvent('note.labelled', { label: { en: ' ' } })).toThrow(
      'note.labelled: label.en must be a text, not empty',
    );
  });

  it('starts the sentence of a refused action with "Denied", in the locale asked for', async () => {
    const t = setup();

    await inContext(t, () =>
      t.audit.deny.Renamed({
        target: { id: 'ws_1', name: 'Acme' },
        changes: diff({ title: 'Acme' }, { title: 'Acme Inc' }),
        reason: 'not_allowed',
      }),
    );

    async function sentence(locale: string) {
      const { entries } = await inContext(t, () => t.audit.read.Renamed({ locale }));

      return toText(entries[0]!.description);
    }

    expect(await sentence('en')).toBe('Denied: Zoë renamed the workspace to Acme Inc');
    expect(await sentence('de')).toBe('Abgelehnt: Zoë hat den Workspace in Acme Inc umbenannt');
    expect(await sentence('sw')).toBe('Denied: Zoë renamed the workspace to Acme Inc');
  });

  it('describes an event without describe as actor, action and target', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'ada@example.com');

    const [entry] = (await inContext(t, () => t.audit.read.MemberRoleUpdated())).entries;

    expect(toText(entry!.description)).toBe('Zoë — member.role_updated — Member');
    expect(entry!.label).toBe('Member role updated');
  });

  it('logs an export the reader stopped early, with what was sent', async () => {
    const t = setup();

    await t.roleChange('usr_m1', 'm1@example.com');
    await t.roleChange('usr_m2', 'm2@example.com');

    await inContext(t, async () => {
      for await (const _line of t.audit.export({ format: 'ndjson' })) break;
    });

    const [exported] = t.database
      .entries()
      .filter((entry) => entry.index.action === 'audit_log.exported');
    const body = JSON.parse(new TextDecoder().decode(exported!.body)) as {
      metadata: { count: number; complete: boolean };
    };

    expect(body.metadata).toMatchObject({ count: 1, complete: false });
  });

  it('keeps an entry at its old version when an upcast cannot read a masked value', async () => {
    const Contact = defineEvent('contact.changed', {
      version: 2,
      standalone: true,
      metadata: z.object({ note: z.string() }),
      privacy: { 'metadata.note': sensitive() },
      upcast: {
        1: (old) => ({ ...old, metadata: { note: (old.metadata.note as string).toUpperCase() } }),
      },
    });
    const OldContact = defineEvent('contact.changed', {
      standalone: true,
      metadata: z.object({ note: z.string() }),
      privacy: { 'metadata.note': sensitive() },
    });
    const t = setup();
    const writer = createInstance(
      { database: t.database, events: { OldContact }, keys: { kek: TEST_KEK } },
      true,
    );
    const reader = createInstance(
      { database: t.database, events: { Contact }, keys: { kek: TEST_KEK } },
      true,
    );

    await writer.context.run(CONTEXT, () => writer.log.OldContact({ metadata: { note: 'hi' } }));

    // Sensitive values are masked by default: `{ $redacted }` has no toUpperCase on `note`.
    const [entry] = (
      await reader.context.run(CONTEXT, () => reader.query({ filter: 'action:contact.changed' }))
    ).entries;

    expect(entry).toMatchObject({
      eventVersion: 1,
      metadata: { note: { $redacted: 'sensitive' } },
    });
  });

  it('exports CSV with a header, escapes formulas, and logs the export', async () => {
    const t = setup();

    await t.roleChange('usr_ada', 'ada@example.com');

    let csv = '';

    await inContext(t, async () => {
      for await (const chunk of t.audit.export({ format: 'csv', filter: 'action:member.*' })) {
        csv += chunk;
      }
    });

    const lines = csv.trim().split('\n');

    expect(lines[0]).toBe('# filter: action:member.*');
    expect(lines[3]!.split(',').slice(0, 3)).toEqual(['id', 'occurred_at', 'recorded_at']);
    expect(lines).toHaveLength(5);
    expect(lines[4]).toContain('member.role_updated');
    expect(
      t.database.entries().filter((entry) => entry.index.action === 'audit_log.exported'),
    ).toHaveLength(1);
  });
});
