import * as v from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { ALL_EVENTS, MemberRoleUpdated, MonitorPaused } from './_test/events.ts';
import { auditeur, createInstance } from './auditeur.ts';
import { canonicalize } from './canonicalize.ts';
import { emailIndex, generateKek, importKek } from './crypto.ts';
import { decodeEntry } from './decode.ts';
import { diff } from './diff.ts';
import {
  AuditAdapterError,
  AuditConfigError,
  AuditTenantError,
  AuditValidationError,
} from './errors.ts';
import { defineEvent, pii, secret, sensitive } from './events/index.ts';
import { memoryAdapter } from './memory/adapter.ts';
import { memoryKeyStore } from './memory/key-store.ts';
import { writerOf } from './named-methods.ts';
import { sha256Hex } from './seal-hash.ts';
import type { NewEntry } from './adapter.ts';
import type { AuditeurOptions } from './auditeur-types.ts';
import type { EventMap } from './events/index.ts';
import type { MemoryTx } from './memory/tx.ts';
import type { AuditEntry } from './types.ts';

const TENANT = 'tenant_acme';
const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' };

async function setup<E extends EventMap = typeof ALL_EVENTS>(
  extra: Partial<AuditeurOptions<MemoryTx, E>> = {},
) {
  const kek = generateKek();
  const database = memoryAdapter();
  const keyStore = memoryKeyStore(await importKek(kek));
  const events = ALL_EVENTS as unknown as E;

  const audit = createInstance({ database, events, keys: keyStore, ...extra }, true);
  const context = { tenantId: TENANT, actor: { type: 'user' as const, user: ZOE } };

  async function stored() {
    return database.scan(TENANT, { limit: 100 });
  }

  async function decoded() {
    return Promise.all((await stored()).map((entry) => decodeEntry(entry, keyStore)));
  }

  return { audit, database, keyStore, context, stored, decoded };
}

type Setup = Awaited<ReturnType<typeof setup<typeof ALL_EVENTS>>>;

function roleChange(tx: MemoryTx) {
  return {
    tx,
    target: { id: 'mem_1', name: 'Ada' },
    affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
    changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
    metadata: { ticket: 'SUP-123' },
  };
}

describe('writing in the app transaction', () => {
  it('commits with the transaction', async () => {
    const t = await setup();
    const entry = await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    expect(entry).toMatchObject({
      tenantId: TENANT,
      action: 'member.role_updated',
      eventVersion: 1,
      source: 'internal',
      outcome: 'allowed',
      actor: { type: 'user', user: ZOE },
      target: { type: 'member', id: 'mem_1', name: 'Ada' },
      changes: { fields: ['role'], before: { role: 'viewer' }, after: { role: 'admin' } },
      metadata: { ticket: 'SUP-123' },
      seal: null,
    });
    expect(entry.occurredAt).toBe(entry.recordedAt);
    expect(await t.decoded()).toEqual([entry]);
  });

  it('leaves nothing behind when the transaction rolls back', async () => {
    const t = await setup();

    await expect(
      t.audit.context.run(t.context, () =>
        t.database.transaction(async (tx) => {
          await t.audit.log.MemberRoleUpdated(roleChange(tx));
          throw new Error('the business write failed');
        }),
      ),
    ).rejects.toThrow('the business write failed');

    expect(await t.stored()).toEqual([]);
  });

  it('refuses to log without tx', async () => {
    const t = await setup();
    const input = { ...roleChange(null as never), tx: undefined };

    await expect(
      t.audit.context.run(t.context, () => t.audit.log.MemberRoleUpdated(input as never)),
    ).rejects.toThrow(/needs tx/);
  });

  it('commits a denial even when the transaction rolls back', async () => {
    const t = await setup();

    await t.audit.context
      .run(t.context, () =>
        t.database.transaction(async () => {
          await t.audit.deny.MemberRoleUpdated({
            target: { id: 'mem_1' },
            affectedUser: { id: 'usr_ada' },
            reason: 'scope members:write not granted',
          });
          throw new Error('denied');
        }),
      )
      .catch(() => undefined);

    const [entry] = await t.decoded();

    expect(entry).toMatchObject({
      outcome: 'denied',
      denialReason: 'scope members:write not granted',
    });
    expect(entry!.changes).toBeNull();
  });
});

describe('what is stored', () => {
  it('stores the canonical body and its hash', async () => {
    const t = await setup();

    await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    const [row] = await t.stored();
    const text = new TextDecoder().decode(row!.body);

    expect(canonicalize(JSON.parse(text))).toBe(text);
    expect(row!.bodyHash).toBe(await sha256Hex(text));
    expect(Object.keys(JSON.parse(text))).toEqual([
      'action',
      'actor',
      'affectedUser',
      'batchId',
      'callId',
      'causedBy',
      'changes',
      'denialReason',
      'eventVersion',
      'format',
      'id',
      'idempotencyKey',
      'metadata',
      'occurredAt',
      'origin',
      'outcome',
      'requestId',
      'source',
      'target',
      'tenantId',
      'tier',
    ]);
  });

  it('encrypts personal data, so no email or IP is in the stored bytes', async () => {
    const t = await setup();
    const context = { ...t.context, origin: { ip: '203.0.113.9', userAgent: 'Firefox' } };

    await t.audit.context.run(context, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    const [row] = await t.stored();
    const text = new TextDecoder().decode(row!.body);

    for (const plain of ['zoe@example.com', 'Zoë', 'ada@example.com', '203.0.113.9', 'Firefox']) {
      expect(text).not.toContain(plain);
    }

    expect(text).toContain('"$enc"');

    const [entry] = await t.decoded();

    expect(entry!.actor).toEqual({ type: 'user', user: ZOE });
    expect(entry!.origin).toEqual({ ip: '203.0.113.9', userAgent: 'Firefox', country: null });
  });

  it('encrypts a person target’s name under their key, and leaves other targets plain', async () => {
    const t = await setup();

    await t.audit.context.run(t.context, () =>
      t.database.transaction(async (tx) => {
        await t.audit.log.MemberRoleUpdated({
          ...roleChange(tx),
          target: { id: 'usr_grace', name: 'Grace Hopper' },
        });
        await t.audit.log.MonitorPaused({
          tx,
          target: { id: 'mon_1', name: 'API uptime' },
          metadata: { reason: 'x' },
        });
      }),
    );

    const [member, monitor] = await t.stored();
    const memberBody = JSON.parse(new TextDecoder().decode(member!.body));

    expect(JSON.stringify(memberBody)).not.toContain('Grace Hopper');
    expect(new TextDecoder().decode(monitor!.body)).toContain('API uptime');

    // Erasing the person hides their name as a target; the id stays.
    await t.keyStore.destroy(TENANT, [memberBody.target.name.$enc.kid]);

    const [entry] = await t.decoded();

    expect(entry!.target).toEqual({
      type: 'member',
      id: 'usr_grace',
      name: { $redacted: 'erased' },
    });
  });

  it('encrypts a person target’s name that resolveTarget filled in', async () => {
    const t = await setup({ resolveTarget: { member: async () => ({ name: 'Grace Hopper' }) } });

    const entry = await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) =>
        t.audit.log.MemberRoleUpdated({ ...roleChange(tx), target: { id: 'usr_grace' } }),
      ),
    );

    const [stored] = await t.stored();

    expect(entry.target).toEqual({ type: 'member', id: 'usr_grace', name: 'Grace Hopper' });
    expect(new TextDecoder().decode(stored!.body)).not.toContain('Grace Hopper');
  });

  it('refuses targetIsPerson without a target', () => {
    expect(() => defineEvent('member.noted', { targetIsPerson: true as never })).toThrow(
      /targetIsPerson needs a target/,
    );
  });

  it('shows erased data as erased, never as null, and keeps the ids', async () => {
    const t = await setup();

    await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    const [row] = await t.stored();
    const body = JSON.parse(new TextDecoder().decode(row!.body));

    await t.keyStore.destroy(TENANT, [body.affectedUser.email.$enc.kid]);

    const [entry] = await t.decoded();

    expect(entry!.affectedUser).toEqual({
      id: 'usr_ada',
      email: { $redacted: 'erased' },
      name: { $redacted: 'erased' },
    });
    expect(entry!.actor).toEqual({ type: 'user', user: ZOE });
  });

  it('never stores secrets, whatever the mask', async () => {
    const t = await setup();

    await t.audit.context.run(t.context, () =>
      t.database.transaction(async (tx) => {
        await t.audit.log.NotifierUpdated({
          tx,
          target: { id: 'ntf_1' },
          changes: {
            before: { url: 'https://hooks.slack.com/T0/B0/old', severityFilter: 'all' },
            after: { url: 'https://hooks.slack.com/T0/B0/new', severityFilter: 'all' },
          },
        });
        await t.audit.log.ApiKeyCreated({
          tx,
          target: { id: 'key_1' },
          changes: { before: null, after: { name: 'CI', scopes: ['read'] } },
          metadata: { token: 'sk_live_abc', hookPath: '/hooks/T0/xyz' },
        });
      }),
    );

    const text = (await t.stored()).map((row) => new TextDecoder().decode(row.body)).join('\n');

    for (const secretValue of ['hooks.slack.com', 'sk_live_abc', 'T0/xyz']) {
      expect(text).not.toContain(secretValue);
    }

    const [notifier, apiKey] = await t.decoded();

    // The URL changed, even though neither value is stored.
    expect(notifier!.changes!.fields).toEqual(['url']);
    expect(notifier!.changes!.before!.url).toMatchObject({ $secret: { mask: 'fingerprint' } });
    expect(notifier!.changes!.before!.url).not.toEqual(notifier!.changes!.after!.url);
    expect(apiKey!.metadata).toEqual({
      token: { $secret: { v: 1, mask: 'drop', value: null } },
      hookPath: { $secret: { v: 1, mask: 'custom', value: '/hooks…' } },
    });
  });

  it('encrypts sensitive values under the entry key and pii under the subject key', async () => {
    const t = await setup();

    await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) =>
        t.audit.log.SupportNoteAdded({
          tx,
          target: { id: 'mem_1' },
          affectedUser: { id: 'usr_ada' },
          metadata: { note: 'Asked to reset MFA', contactEmail: 'ada@private.example' },
        }),
      ),
    );

    const [row] = await t.stored();
    const body = JSON.parse(new TextDecoder().decode(row!.body));

    expect(body.metadata.note.$enc.kid).toMatch(/^ek_/);
    expect(body.metadata.contactEmail.$enc.kid).toMatch(/^sk_/);
    expect(row!.index.affectedUserId).toBe('usr_ada');

    const [entry] = await t.decoded();

    expect(entry!.metadata).toEqual({
      note: 'Asked to reset MFA',
      contactEmail: 'ada@private.example',
    });
  });

  it('encrypts an anonymous actor’s origin under the entry key', async () => {
    const t = await setup();

    await t.audit.context.run(
      { tenantId: TENANT, actor: { type: 'anonymous' }, origin: { ip: '198.51.100.7' } },
      () => t.audit.log.LoginFailed({ metadata: { username: 'mallory' } }),
    );

    const [row] = await t.stored();
    const body = JSON.parse(new TextDecoder().decode(row!.body));

    expect(body.origin.ip.$enc.kid).toMatch(/^ek_/);
    expect(row!.index.actorType).toBe('anonymous');
    expect(row!.index.actorId).toBeNull();
  });

  it('fills the search columns', async () => {
    const t = await setup({ resolveCountry: () => 'GH' });

    await t.audit.context.run(
      { ...t.context, requestId: 'req_1', origin: { ip: '203.0.113.9' } },
      () =>
        t.database.transaction((tx) =>
          t.audit.log.MemberRoleUpdated({ ...roleChange(tx), idempotencyKey: 'k1' }),
        ),
    );

    const [row] = await t.stored();

    expect(row!.index).toEqual({
      action: 'member.role_updated',
      actorType: 'user',
      actorId: 'usr_zoe',
      affectedUserId: 'usr_ada',
      targetType: 'member',
      targetId: 'mem_1',
      outcome: 'allowed',
      changedFields: ['role'],
      requestId: 'req_1',
      callId: null,
      agentId: null,
      agentName: null,
      country: 'GH',
      occurredAt: null,
      idempotencyKey: 'k1',
      tier: 'critical',
    });
  });
});

describe('context and snapshots', () => {
  it('resolves an id-only user once per context', async () => {
    const resolveUser = vi.fn(async (id: string) => ({ email: `${id}@example.com`, name: id }));
    const t = await setup({ resolveUser });
    const context = { tenantId: TENANT, actor: { type: 'user' as const, id: 'usr_zoe' } };

    const entries = await t.audit.context.run(context, () =>
      t.database.transaction(async (tx) => [
        await t.audit.log.MemberRoleUpdated(roleChange(tx)),
        await t.audit.log.MemberRoleUpdated(roleChange(tx)),
      ]),
    );

    expect(entries[0]!.actor).toEqual({
      type: 'user',
      user: { id: 'usr_zoe', email: 'usr_zoe@example.com', name: 'usr_zoe' },
    });
    expect(resolveUser).toHaveBeenCalledTimes(1);

    await t.audit.context.run(context, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    expect(resolveUser).toHaveBeenCalledTimes(2);
  });

  it('lets the input override the context, and nests contexts', async () => {
    const t = await setup();

    const entry = await t.audit.context.run(t.context, () =>
      t.audit.context.run({ requestId: 'req_inner' }, () =>
        t.database.transaction((tx) =>
          t.audit.log.MemberRoleUpdated({ ...roleChange(tx), tenantId: 'tenant_other' }),
        ),
      ),
    );

    expect(entry).toMatchObject({
      tenantId: 'tenant_other',
      requestId: 'req_inner',
      actor: { type: 'user' },
    });
  });

  it('works without async context through bind()', async () => {
    const t = await setup();
    const bound = t.audit.bind(t.context);

    const entry = await t.database.transaction((tx) => bound.log.MemberRoleUpdated(roleChange(tx)));

    expect(entry.actor).toEqual({ type: 'user', user: ZOE });
  });

  it('needs a tenant', async () => {
    const t = await setup();

    await expect(
      t.audit.context.run({ actor: t.context.actor }, () =>
        t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
      ),
    ).rejects.toThrow(AuditTenantError);
  });

  it('uses the default tenant', async () => {
    const t = await setup({ tenant: { default: TENANT } });
    const entry = await t.audit.context.run({ actor: t.context.actor }, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    expect(entry.tenantId).toBe(TENANT);
  });

  it('records every actor shape', async () => {
    const t = await setup();
    const actors = [
      { type: 'api_key', key: { id: 'key_1', name: 'CI', prefix: 'sk_' }, issuedBy: ZOE },
      { type: 'system', name: 'nightly-cleanup' },
      { type: 'agent', name: 'support-bot', onBehalfOf: { id: 'usr_ada' } },
      { type: 'impersonation', operator: ZOE, subject: { id: 'usr_ada', name: 'Ada' } },
    ] as const;

    for (const actor of actors) {
      const entry = await t.audit.context.run({ tenantId: TENANT, actor }, () =>
        t.database.transaction((tx) =>
          t.audit.log.MonitorPaused({
            tx,
            target: { id: 'mon_1' },
            metadata: { reason: 'deploy' },
          }),
        ),
      );

      expect(entry.actor.type).toBe(actor.type);
    }

    const roles = (await t.decoded()).map((entry) => entry.actor);

    expect(roles).toEqual([
      { type: 'api_key', key: { id: 'key_1', name: 'CI', prefix: 'sk_' }, issuedBy: ZOE },
      { type: 'system', name: 'nightly-cleanup' },
      {
        type: 'agent',
        id: null,
        name: 'support-bot',
        verified: false,
        onBehalfOf: { id: 'usr_ada', email: null, name: null },
      },
      {
        type: 'impersonation',
        operator: ZOE,
        subject: { id: 'usr_ada', email: null, name: 'Ada' },
      },
    ]);
  });
});

describe('validation', () => {
  async function attempt(input: Record<string, unknown>): Promise<unknown> {
    const t = await setup();

    return t.audit.context.run(t.context, () =>
      t.database.transaction((tx) =>
        t.audit.log.MemberRoleUpdated({ ...roleChange(tx), ...input } as never),
      ),
    );
  }

  it.each<[string, Record<string, unknown>]>([
    ['the target id', { target: { id: 'mem\u00001' } }],
    ['the affected user id', { affectedUser: { id: 'usr\u0000ada' } }],
    ['the request id', { requestId: 'req\u00001' }],
    ['the idempotency key', { idempotencyKey: 'key\u00001' }],
    ['the tenant id', { tenantId: 'tenant\u0000acme' }],
  ])('rejects the NUL character in %s, which no search column can hold', async (_name, input) => {
    await expect(attempt(input)).rejects.toThrow(/NUL character/);
  });

  it.each<[string, Record<string, unknown>]>([
    ['the target id', { target: { id: 't'.repeat(513) } }],
    ['the affected user id', { affectedUser: { id: 'u'.repeat(513) } }],
    ['the request id', { requestId: 'r'.repeat(513) }],
    ['the idempotency key', { idempotencyKey: 'k'.repeat(513) }],
    ['the tenant id', { tenantId: 't'.repeat(513) }],
  ])('rejects %s over 512 characters, which an index cannot hold', async (_name, input) => {
    await expect(attempt(input)).rejects.toThrow(/at most 512 characters/);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    [
      'a value the schema rejects',
      { changes: { before: null, after: { role: 'owner' } } },
      /changes.after/,
    ],
    [
      'fields that do not match',
      { changes: { ...diff({ role: 'viewer' }, { role: 'admin' }), fields: ['name'] } },
      /fields/,
    ],
    ['an unknown input field', { tag: 'x' }, /unknown input field "tag"/],
    ['a missing target', { target: undefined }, /needs a target/],
    [
      'a key starting with $',
      { changes: { before: null, after: { role: 'admin', $enc: 1 } } },
      /reserved/,
    ],
    ['occurredAt on an internal event', { occurredAt: new Date() }, /internal/],
    [
      'a Date in the data',
      { changes: { before: null, after: { role: new Date() } } },
      /not JSON|changes.after/,
    ],
    ['a lone surrogate in metadata', { metadata: { ticket: 'a\ud800b' } }, /not valid Unicode/],
    [
      'a lone surrogate in a key',
      { changes: { before: null, after: { role: 'admin', ['\ud800']: 1 } } },
      /not valid Unicode/,
    ],
    [
      'a lone surrogate in a target name',
      { target: { id: 'm', name: '\udc00' } },
      /not valid Unicode/,
    ],
    ['a lone surrogate in a tenant id', { tenantId: 't\ud800' }, /not valid Unicode/],
    ['an IP that is not a string', { origin: { ip: 12345 } }, /origin.ip/],
  ])('rejects %s', async (_name, input, message) => {
    await expect(attempt(input)).rejects.toThrow(message);
    await expect(attempt(input)).rejects.toBeInstanceOf(AuditValidationError);
  });

  it('never stores fields the changes schema does not declare', async () => {
    const t = await setup();
    const row = JSON.parse('{"role":"viewer","passwordHash":"$2b$10$abc","__proto__":{"x":1}}') as {
      role: 'viewer';
    };

    await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) =>
        t.audit.log.MemberRoleUpdated({
          ...roleChange(tx),
          changes: { before: row, after: { ...row, role: 'admin' as const } },
        }),
      ),
    );

    const [stored] = await t.stored();
    const text = new TextDecoder().decode(stored!.body);

    expect(text).not.toContain('passwordHash');
    expect(text).not.toContain('__proto__');
    expect((await t.decoded())[0]!.changes).toEqual({
      fields: ['role'],
      before: { role: 'viewer' },
      after: { role: 'admin' },
    });
  });

  it('accepts diff() of whole rows when undeclared columns changed too', async () => {
    const t = await setup();
    const row: { role: 'viewer' | 'admin'; updatedAt: string; passwordHash: string } = {
      role: 'viewer',
      updatedAt: '2026-01-01',
      passwordHash: 'h1',
    };

    const next = { ...row, role: 'admin' as const, updatedAt: '2026-01-02' };

    const entry = await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) =>
        t.audit.log.MemberRoleUpdated({ ...roleChange(tx), changes: diff(row, next) }),
      ),
    );

    expect(entry.changes).toEqual({
      fields: ['role'],
      before: { role: 'viewer' },
      after: { role: 'admin' },
    });
  });

  it('checks the output of custom masks and pii() subject functions for valid Unicode', async () => {
    const Cut = defineEvent('hook.cut', {
      standalone: true,
      metadata: z.object({ url: z.string(), note: z.string() }),
      privacy: {
        'metadata.url': secret({ mask: (value) => String(value).slice(0, 1) }),
        'metadata.note': pii(() => '\ud800'),
      },
    });
    const t = await setup({ events: { Cut } });

    await expect(
      t.audit.context.run(t.context, () =>
        t.audit.log.Cut({ metadata: { url: '😂 hook', note: 'n' } }),
      ),
    ).rejects.toThrow(AuditValidationError);
  });

  it('honors strict schemas and refinements on changes', async () => {
    const Strict = defineEvent('plan.updated', {
      standalone: true,
      changes: z.strictObject({ seats: z.number() }).refine((value) => value.seats > 0),
    });
    const t = await setup({ events: { Strict } });

    async function setSeats(after: Record<string, unknown>): Promise<unknown> {
      return t.audit.context.run(t.context, () =>
        t.audit.log.Strict({ changes: { before: null, after: after as { seats: number } } }),
      );
    }

    await expect(setSeats({ seats: 3, extra: 1 })).rejects.toThrow(AuditValidationError);
    await expect(setSeats({ seats: -5 })).rejects.toThrow(AuditValidationError);
    await expect(setSeats({ seats: 3 })).resolves.toMatchObject({
      changes: { after: { seats: 3 } },
    });
  });

  it('refuses a partial side when the schema cannot list its fields (valibot)', async () => {
    const Renamed = defineEvent('team.renamed', {
      standalone: true,
      changes: v.object({ name: v.string(), slug: v.string() }),
    });
    const t = await setup({ events: { Renamed } });

    await expect(
      t.audit.context.run(t.context, () =>
        t.audit.log.Renamed({ changes: { before: { name: 'A' }, after: { name: 'B' } } }),
      ),
    ).rejects.toThrow(/cannot list the fields/);
    await expect(
      t.audit.context.run(t.context, () =>
        t.audit.log.Renamed({
          changes: { before: { name: 'A', slug: 'a' }, after: { name: 'B', slug: 'a' } },
        }),
      ),
    ).resolves.toMatchObject({ changes: { fields: ['name'] } });
  });

  it('hides private values in validation errors', async () => {
    const Rotated = defineEvent('webhook.rotated', {
      standalone: true,
      metadata: v.object({ token: v.pipe(v.string(), v.regex(/^sk_live_[a-z]{10}$/)) }),
      privacy: { 'metadata.token': secret() },
    });
    const t = await setup({ events: { Rotated } });
    const error = (await t.audit.context
      .run(t.context, () => t.audit.log.Rotated({ metadata: { token: 'sk_live_REALSECRET123' } }))
      .catch((caught: unknown) => caught)) as AuditValidationError;

    expect(error).toBeInstanceOf(AuditValidationError);
    expect(error.message).not.toContain('REALSECRET');
    expect(JSON.stringify(error.issues)).not.toContain('REALSECRET');
    expect(error.message).toContain('token');
  });

  it('accepts a side that leaves fields out (Partial<T>)', async () => {
    const changes = { before: { url: 'https://a.dev' }, after: { url: 'https://b.dev' } };
    const t = await setup();

    await expect(
      t.audit.context.run(t.context, () =>
        t.database.transaction((tx) =>
          t.audit.log.NotifierUpdated({ tx, target: { id: 'n' }, changes }),
        ),
      ),
    ).resolves.toMatchObject({ changes: { fields: ['url'] } });
  });

  it('checks metadata with valibot and arktype schemas too', async () => {
    const t = await setup();

    await expect(
      t.audit.context.run(t.context, () =>
        t.database.transaction((tx) =>
          t.audit.log.MonitorPaused({
            tx,
            target: { id: 'mon_1' },
            metadata: { reason: 1 as never },
          }),
        ),
      ),
    ).rejects.toThrow(/metadata is not valid/);
  });

  it('requires occurredAt for external events and keeps it', async () => {
    const t = await setup();
    const entry = await t.audit.context.run(t.context, () =>
      t.audit.log.InvoicePaid({
        occurredAt: '2026-01-31T09:15:00Z',
        metadata: { invoiceId: 'in_1' },
      }),
    );

    expect(entry.occurredAt).toBe('2026-01-31T09:15:00.000Z');
    expect(entry.recordedAt).not.toBe(entry.occurredAt);
  });

  it.each<[string, string | Date]>([
    ['loose text', 'March 3 2020'],
    ['a date with no time', '2026-01-31'],
    ['a year past 9999', new Date(Date.UTC(12000, 0, 1))],
    ['a day the month does not have', '2026-02-30T10:00:00Z'],
    ['February 29 of a year that is not a leap year', '2026-02-29T10:00:00Z'],
    ['year 0000', '0000-06-01T00:00:00Z'],
  ])('rejects occurredAt as %s', async (_name, occurredAt) => {
    const t = await setup();

    await expect(
      t.audit.context.run(t.context, () =>
        t.audit.log.InvoicePaid({ occurredAt, metadata: { invoiceId: 'in_1' } }),
      ),
    ).rejects.toThrow(/RFC 3339/);
  });

  it('rejects a lone surrogate in a denial reason, as a validation error', async () => {
    const t = await setup();

    await expect(
      t.audit.context.run({ tenantId: TENANT, actor: { type: 'anonymous' } }, () =>
        t.audit.deny.MemberRoleUpdated({
          target: { id: 'm' },
          affectedUser: { id: 'u' },
          reason: 'x\ud800',
        }),
      ),
    ).rejects.toThrow(AuditValidationError);
  });
});

describe('idempotency, linked and batch writes', () => {
  it('returns the original entry for a repeated idempotency key', async () => {
    const t = await setup();

    function log() {
      return t.audit.context.run(t.context, () =>
        t.database.transaction((tx) =>
          t.audit.log.MemberRoleUpdated({ ...roleChange(tx), idempotencyKey: 'once' }),
        ),
      );
    }

    const first = await log();
    const second = await log();

    expect(second).toEqual(first);
    expect(await t.stored()).toHaveLength(1);
  });

  it('links effects to their cause in one insert', async () => {
    const t = await setup();
    const entries = await t.audit.context.run(t.context, async () => {
      const cause = await t.audit.stage.MonitorPaused({
        target: { id: 'mon_1' },
        metadata: { reason: 'incident' },
      });
      const effect = await t.audit.stage.MonitorPaused({
        target: { id: 'mon_2' },
        metadata: { reason: 'incident' },
      });

      return t.database.transaction((tx) => t.audit.logLinked({ tx, cause, effects: [effect] }));
    });

    expect(entries[0]!.causedBy).toBeNull();
    expect(entries[1]!.causedBy).toBe(entries[0]!.id);
  });

  it('writes no effects again when the cause is a retry, so no effect points at a missing cause', async () => {
    const t = await setup();
    const runs: AuditEntry[][] = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      runs.push(
        await t.audit.context.run(t.context, async () => {
          const cause = await t.audit.stage.MonitorPaused({
            target: { id: 'mon_1' },
            metadata: { reason: 'incident' },
            idempotencyKey: 'job-1',
          });
          const effect = await t.audit.stage.MonitorPaused({
            target: { id: 'mon_2' },
            metadata: { reason: 'incident' },
          });

          return t.database.transaction((tx) =>
            t.audit.logLinked({ tx, cause, effects: [effect] }),
          );
        }),
      );
    }

    const [first, second] = runs as [AuditEntry[], AuditEntry[]];

    expect(second.map((entry) => entry.id)).toEqual([first[0]!.id]);
    expect(await t.stored()).toHaveLength(2);
  });

  it('writes the same staged entry correctly twice (a retried batch)', async () => {
    const t = await setup();

    const entries = await t.audit.context.run(t.context, async () => {
      const staged = await t.audit.stage.SupportNoteAdded({
        target: { id: 'mem_1' },
        affectedUser: { id: 'usr_ada' },
        metadata: { note: 'hello', contactEmail: 'ada@private.example' },
      });
      const first = await t.database.transaction((tx) =>
        t.audit.logBatch({ tx, entries: [staged] }),
      );
      const second = await t.database.transaction((tx) =>
        t.audit.logBatch({ tx, entries: [staged] }),
      );

      return [...first, ...second];
    });

    expect(entries.map((entry) => entry.metadata.note)).toEqual(['hello', 'hello']);
    expect((await t.decoded()).map((entry) => entry.metadata)).toEqual([
      { note: 'hello', contactEmail: 'ada@private.example' },
      { note: 'hello', contactEmail: 'ada@private.example' },
    ]);
  });

  it('writes a batch all or nothing, with one batchId', async () => {
    const t = await setup();

    const entries = await t.audit.context.run(t.context, async () => {
      const staged = await Promise.all(
        ['mon_1', 'mon_2', 'mon_3'].map((id) =>
          t.audit.stage.MonitorPaused({ target: { id }, metadata: { reason: 'maintenance' } }),
        ),
      );

      return t.database.transaction((tx) => t.audit.logBatch({ tx, entries: staged }));
    });

    expect(new Set(entries.map((entry) => entry.batchId)).size).toBe(1);
    expect(entries[0]!.batchId).not.toBeNull();
    expect(await t.stored()).toHaveLength(3);
  });

  it('refuses a batch larger than the adapter allows, instead of splitting it', async () => {
    const database = memoryAdapter();
    const limited = { ...database, capabilities: { ...database.capabilities, maxBatch: 1 } };
    const audit = auditeur({
      database: limited,
      events: { MonitorPaused },
      keys: { kek: generateKek() },
    });

    await expect(
      audit.context.run({ tenantId: TENANT, actor: { type: 'system', name: 'job' } }, async () => {
        const entries = [
          await audit.stage.MonitorPaused({ target: { id: 'a' }, metadata: { reason: 'x' } }),
          await audit.stage.MonitorPaused({ target: { id: 'b' }, metadata: { reason: 'x' } }),
        ];

        return database.transaction((tx) => audit.logBatch({ tx, entries }));
      }),
    ).rejects.toThrow(AuditAdapterError);
  });

  it('gives the database error code of a failed insert, also when a driver wraps the error', async () => {
    const database = memoryAdapter();
    let failure: object = { code: '40001' };
    const audit = auditeur({
      database: {
        ...database,
        insert: () => Promise.reject(Object.assign(new Error('boom'), failure)),
      },
      events: { MemberRoleUpdated },
      keys: { kek: generateKek() },
    });
    const codes: unknown[] = [];

    for (failure of [{ code: '40001' }, { cause: { code: '40P01' } }]) {
      const error = (await audit.context
        .run({ tenantId: TENANT, actor: { type: 'system', name: 'job' } }, () =>
          database.transaction((tx) => audit.log.MemberRoleUpdated(roleChange(tx) as never)),
        )
        .catch((caught: unknown) => caught)) as AuditAdapterError;

      expect(error).toBeInstanceOf(AuditAdapterError);
      codes.push(error.code);
    }

    expect(codes).toEqual(['40001', '40P01']);
  });
});

describe('registration', () => {
  it('lets two instances have the same event, each writing to its own database', async () => {
    const Shared = defineEvent('workspace.renamed', { standalone: true });
    const firstDatabase = memoryAdapter();
    const secondDatabase = memoryAdapter();

    const first = auditeur({
      database: firstDatabase,
      events: { Shared },
      keys: { kek: generateKek() },
    });
    const second = auditeur({
      database: secondDatabase,
      events: { Shared },
      keys: { kek: generateKek() },
    });
    const context = { tenantId: TENANT, actor: { type: 'system' as const, name: 'job' } };

    await first.context.run(context, () => first.log.Shared({}));
    await second.context.run(context, () => second.log.Shared({}));
    await second.context.run(context, () => second.log.Shared({}));

    expect(await firstDatabase.scan(TENANT, { limit: 10 })).toHaveLength(1);
    expect(await secondDatabase.scan(TENANT, { limit: 10 })).toHaveLength(2);
  });

  it('refuses events given as an array', () => {
    const options = { database: memoryAdapter(), keys: { kek: generateKek() } };

    expect(() => auditeur({ ...options, events: [MonitorPaused] as never })).toThrow(
      AuditConfigError,
    );
    expect(() => auditeur({ ...options, events: [MonitorPaused] as never })).toThrow(
      /events is an object of events by the name you log them with/,
    );
  });

  it('refuses to write an event that is not in the instance', async () => {
    const Unregistered = defineEvent('workspace.deleted', { standalone: true });
    const audit = auditeur({ database: memoryAdapter(), events: {}, keys: { kek: generateKek() } });

    await expect(
      audit.context.run({ tenantId: TENANT, actor: { type: 'system', name: 'job' } }, () =>
        writerOf(audit).log(Unregistered, {}),
      ),
    ).rejects.toThrow(AuditConfigError);
    expect(audit.has(Unregistered)).toBe(false);
  });

  it('has a method for each event name, and none for an event that is not in the instance', () => {
    const audit = auditeur({
      database: memoryAdapter(),
      events: { MonitorPaused },
      keys: { kek: generateKek() },
    });

    expect(Object.keys(audit.log)).toEqual(['MonitorPaused']);
    expect(Object.keys(audit.deny)).toEqual(['MonitorPaused']);
    expect(Object.keys(audit.stage)).toEqual(['MonitorPaused']);
    expect(Object.keys(audit.read)).toEqual(['MonitorPaused']);
    expect(Object.keys(audit.bind({ tenantId: TENANT }).log)).toEqual(['MonitorPaused']);
  });

  it('reads one event with audit.read.Event(), and everything with audit.query()', async () => {
    const t = await setup();

    await t.audit.context.run(t.context, async () => {
      await t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx)));
      await t.audit.log.LoginFailed({ metadata: { username: 'mallory' } });
    });

    const one = await t.audit.context.run(t.context, () => t.audit.read.MemberRoleUpdated());
    const all = await t.audit.context.run(t.context, () => t.audit.query({ limit: 10 }));
    const overridden = await t.audit.context.run(t.context, () =>
      t.audit.read.MemberRoleUpdated({ filter: 'action:auth.login_failed' }),
    );

    expect(one.entries.map((entry) => entry.action)).toEqual(['member.role_updated']);
    expect(overridden.entries.map((entry) => entry.action)).toEqual(['member.role_updated']);
    expect(all.entries.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['auth.login_failed', 'member.role_updated']),
    );
  });

  it('reads as the bound actor with audit.bind(context).read.Event()', async () => {
    const t = await setup();
    const bound = t.audit.bind(t.context);

    await t.database.transaction((tx) => bound.log.MemberRoleUpdated(roleChange(tx)));

    const page = await bound.read.MemberRoleUpdated();

    expect(page.entries.map((entry) => entry.action)).toEqual(['member.role_updated']);

    const [viewed] = (await t.decoded()).filter((entry) => entry.action === 'audit_log.viewed');

    expect(viewed!.actor).toEqual({ type: 'user', user: ZOE });
  });

  it('checks action names', () => {
    expect(() => defineEvent('MemberUpdated', {})).toThrow(AuditConfigError);
    expect(() => defineEvent('audit_log.viewed', {})).toThrow(/reserved/);
  });
});

describe('sealing and health', () => {
  async function writeRoleChanges(t: Setup, tenants: string[]) {
    for (const tenantId of tenants) {
      await t.audit.context.run({ ...t.context, tenantId }, () =>
        t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
      );
    }
  }

  it('seals every tenant with unsealed entries, and reports the backlog in health', async () => {
    const t = await setup();

    await writeRoleChanges(t, ['tenant_a', 'tenant_b', 'tenant_a']);

    expect(await t.audit.health()).toMatchObject({ sealing: 'deferred', pending: 3, problems: [] });
    expect(await t.audit.seal()).toMatchObject({ sealed: 3, tenants: 2, more: false });
    expect(await t.audit.health()).toMatchObject({ pending: 0, oldestPendingMs: null });
    expect(await t.audit.seal()).toEqual({
      sealed: 0,
      tenants: 0,
      more: false,
      checkpoints: 0,
      anchored: 0,
      anchorErrors: [],
      certificates: 0,
    });
  });

  it('seals one tenant at a time when asked, and says when its limit left entries behind', async () => {
    const t = await setup();

    await writeRoleChanges(t, ['tenant_a', 'tenant_a', 'tenant_b']);

    expect(await t.audit.seal({ tenantId: 'tenant_a', limit: 1 })).toMatchObject({
      sealed: 1,
      tenants: 1,
      more: true,
    });
    expect((await t.audit.health()).pending).toBe(2);
  });

  it('seals in the background until stopped', async () => {
    const t = await setup();
    const sealer = t.audit.startSealer({ intervalMs: 5 });

    await writeRoleChanges(t, ['tenant_a', 'tenant_b']);
    await vi.waitFor(async () => expect((await t.audit.health()).pending).toBe(0));
    await sealer.stop();
    await writeRoleChanges(t, ['tenant_a']);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect((await t.audit.health()).pending).toBe(1);
  });

  it('keeps sealing after a run fails, and reports the failure', async () => {
    const t = await setup();
    const errors: unknown[] = [];
    let calls = 0;
    const flaky = {
      ...t.database,
      async pendingTenants(options: { limit: number }) {
        calls += 1;

        if (calls === 1) throw new Error('database is down');

        return t.database.pendingTenants(options);
      },
    };

    const audit = createInstance(
      { database: flaky, events: { MonitorPaused }, keys: t.keyStore },
      true,
    );

    const sealer = audit.startSealer({ intervalMs: 5, onError: (error) => errors.push(error) });

    await audit.context.run(t.context, () =>
      t.database.transaction((tx) =>
        audit.log.MonitorPaused({ tx, target: { id: 'mon_1' }, metadata: { reason: 'deploy' } }),
      ),
    );
    await vi.waitFor(async () => expect((await t.audit.health()).pending).toBe(0));
    await sealer.stop();

    expect(errors).toEqual([new Error('database is down')]);
  });

  it('seals the other tenants when one cannot be sealed, then reports it', async () => {
    const t = await setup();
    const broken = {
      ...t.database,
      seal(tenantId: string, options: { limit: number }) {
        if (tenantId === 'tenant_a') return Promise.reject(new Error('tenant_a is broken'));

        return t.database.seal(tenantId, options);
      },
    };

    const audit = createInstance({ database: broken, events: {}, keys: t.keyStore }, true);

    // tenant_a waits longest, so it comes first in every run.
    await writeRoleChanges(t, ['tenant_a', 'tenant_b']);

    const failure = await audit.seal().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuditAdapterError);
    expect((failure as Error).message).toMatch(/failed for 1 of 2 tenants.*1 entries/);
    expect(await t.database.pendingTenants({ limit: 10 })).toEqual(['tenant_a']);
  });

  it('seals inline, inside the transaction that writes the entry', async () => {
    const t = await setup({ sealing: 'inline' });

    await writeRoleChanges(t, ['tenant_a', 'tenant_a']);

    const entries = await t.database.scan('tenant_a', { limit: 10 });

    expect(entries.map((entry) => entry.seal?.sequence)).toEqual([1, 2]);
    expect(await t.audit.health()).toMatchObject({ sealing: 'inline', pending: 0 });
  });

  it('refuses inline sealing on an adapter that cannot do it, and an unknown mode', async () => {
    const t = await setup();
    const deferredOnly = {
      ...t.database,
      capabilities: { ...t.database.capabilities, sealing: 'deferred' as const },
    };

    expect(() =>
      createInstance(
        { database: deferredOnly, events: {}, keys: t.keyStore, sealing: 'inline' },
        true,
      ),
    ).toThrow(AuditConfigError);
    expect(() =>
      createInstance(
        { database: t.database, events: {}, keys: t.keyStore, sealing: 'later' as never },
        true,
      ),
    ).toThrow(AuditConfigError);
  });
});

describe('rotating the KEK', () => {
  it('checks readWith, and reads old keys through it once rewrapped', async () => {
    const database = memoryAdapter();
    const old = generateKek();
    const fresh = generateKek();
    // Encrypted under the entry's own key, so reading it needs that key.
    const Noted = defineEvent('note.added', {
      metadata: v.object({ note: v.string() }),
      privacy: { 'metadata.note': sensitive() },
    });
    const tenant = { tenantId: 'acme', actor: { type: 'system' as const, name: 'ops' } };

    function make(keys: AuditeurOptions<unknown>['keys']) {
      return createInstance(
        {
          database,
          events: { Noted },
          keys,
          authorize: () => ({ allow: true, sensitive: 'decrypt' }),
        },
        true,
      );
    }

    expect(() => make({ kek: fresh, kekId: 'k2', readWith: [{ kek: old, kekId: 'k2' }] })).toThrow(
      'the KEK id k2 is given twice',
    );
    expect(() => make({ kek: fresh, readWith: [{ kek: old }] as never })).toThrow(
      'keys.readWith must be a list of { kek, kekId }',
    );

    const before = make({ kek: old, kekId: 'k1' });

    await database.transaction((tx) =>
      before.context.run(tenant, () => before.log.Noted({ tx, metadata: { note: 'hi' } })),
    );

    const rotating = make({ kek: fresh, kekId: 'k2', readWith: [{ kek: old, kekId: 'k1' }] });
    const report = await rotating.context.run(tenant, () => rotating.rewrapKeys());

    expect(report).toMatchObject({ kekId: 'k2', tenants: [{ tenantId: 'acme' }] });
    await expect(rotating.rewrapKeys({ batchSize: 0 })).rejects.toThrow('batchSize');

    // The old KEK can go: the new one alone reads the old entry, and writes new ones.
    const after = make({ kek: fresh, kekId: 'k2' });
    const page = await after.context.run(tenant, () =>
      after.query({ filter: 'action:note.added' }),
    );

    expect(page.entries[0]!.metadata).toEqual({ note: 'hi' });
    await database.transaction((tx) =>
      after.context.run(tenant, () => after.log.Noted({ tx, metadata: { note: 'again' } })),
    );
    // Without the new KEK, the old instance cannot read keys any more.
    await expect(
      before.context.run(tenant, () => before.query({ filter: 'action:note.added' })),
    ).rejects.toThrow('which this instance was not given');
  });
});

describe('the subject directory', () => {
  it('lists every person with an email, by an HMAC of the email, never the email itself', async () => {
    const t = await setup();
    const rows: NewEntry[][] = [];
    const insert = t.database.insert;

    t.database.insert = (tx, entries, options) => {
      rows.push(entries);

      return insert(tx, entries, options);
    };

    await t.audit.context.run(t.context, () =>
      t.database.transaction((tx) => t.audit.log.MemberRoleUpdated(roleChange(tx))),
    );

    const directory = rows[0]![0]!.directory;
    const indexKey = (
      await t.keyStore.keysFor(null, TENANT, { subjects: [], tenant: ['index'], entry: false })
    ).tenant.get('index')!;

    expect(directory).toEqual([
      { subjectId: 'usr_zoe', emailHmac: await emailIndex(indexKey, 'zoe@example.com') },
      { subjectId: 'usr_ada', emailHmac: await emailIndex(indexKey, 'ada@example.com') },
    ]);
    expect(JSON.stringify(directory)).not.toContain('example.com');
  });

  it('is empty when no one in the entry has a known email', async () => {
    const t = await setup();
    const rows: NewEntry[][] = [];
    const insert = t.database.insert;

    t.database.insert = (tx, entries, options) => {
      rows.push(entries);

      return insert(tx, entries, options);
    };

    await t.audit.context.run({ tenantId: TENANT, actor: { type: 'system', name: 'job' } }, () =>
      t.audit.deny.LoginFailed({ reason: 'bad password', metadata: { username: 'zoe' } }),
    );

    expect(rows[0]![0]!.directory).toEqual([]);
  });
});

describe('deadlocks in the memory adapter', () => {
  interface Step {
    tenantId?: string;
    user?: string;
    idempotencyKey?: string;
  }

  function log(t: Setup, tx: MemoryTx, step: Step) {
    return t.audit.context.run({ ...t.context, tenantId: step.tenantId ?? TENANT }, () =>
      t.audit.log.MemberRoleUpdated({
        ...roleChange(tx),
        affectedUser: { id: step.user ?? 'usr_ada', email: 'ada@example.com', name: 'Ada' },
        ...(step.idempotencyKey === undefined ? {} : { idempotencyKey: step.idempotencyKey }),
      }),
    );
  }

  /** Commits one entry per tenant, so the shared keys (actor, target, tenant) already exist. */
  async function warmUp(t: Setup, tenants: string[] = [TENANT]) {
    for (const tenantId of tenants) await t.database.transaction((tx) => log(t, tx, { tenantId }));
  }

  /** Two transactions take `a` and `b`, then each wants what the other took. */
  async function crossed(t: Setup, a: Step, b: Step) {
    let arrived = 0;
    let bothArrived!: () => void;
    const barrier = new Promise<void>((resolve) => {
      bothArrived = resolve;
    });

    function run(first: Step, second: Step) {
      return t.database.transaction(async (tx) => {
        await log(t, tx, first);
        arrived += 1;
        if (arrived === 2) bothArrived();
        await barrier;
        await log(t, tx, second);
      });
    }

    const results = await Promise.allSettled([run(a, b), run(b, a)]);
    const failed = results.filter((result) => result.status === 'rejected');

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.reason).toBeInstanceOf(AuditAdapterError);
    expect((failed[0]!.reason as Error).message).toMatch(/^Deadlock/);
  }

  it('fails one of two transactions that create the same new keys in opposite orders', async () => {
    const t = await setup();

    await warmUp(t);
    await crossed(t, { user: 'usr_a' }, { user: 'usr_b' });

    expect(await t.decoded()).toHaveLength(3);
  });

  it('fails one of two transactions that write the same idempotency keys in opposite orders', async () => {
    const t = await setup();

    await warmUp(t);
    await crossed(t, { idempotencyKey: 'k1' }, { idempotencyKey: 'k2' });

    expect(await t.stored()).toHaveLength(3);
  });

  it('fails one of two inline sealers that take the same chain heads in opposite orders', async () => {
    const t = await setup({ sealing: 'inline' });

    await warmUp(t, ['tenant_a', 'tenant_b']);
    await crossed(t, { tenantId: 'tenant_a' }, { tenantId: 'tenant_b' });

    for (const tenantId of ['tenant_a', 'tenant_b']) {
      const entries = await t.database.scan(tenantId, { limit: 10 });

      expect(entries.map((entry) => entry.seal?.sequence)).toEqual([1, 2]);
    }
  });
});
