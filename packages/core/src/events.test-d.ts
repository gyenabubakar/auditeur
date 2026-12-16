// Type tests, checked by `tsc`. Each @ts-expect-error line must stay an error.
import { expectTypeOf } from 'vitest';
import * as z from 'zod';
import {
  ApiKeyCreated,
  InvoicePaid,
  LoginFailed,
  MemberRoleUpdated,
  MonitorPaused,
} from './_test/events.ts';
import { auditeur } from './auditeur.ts';
import { diff } from './diff.ts';
import { defineEvent, pii, secret, sensitive } from './events/index.ts';
import { memoryAdapter } from './memory/adapter.ts';
import type { MaskedSecret } from './crypto.ts';
import type { MemoryTx } from './memory/tx.ts';
import type { ActorView, AuditEntry, OriginView, Redacted, TargetView, UserView } from './types.ts';

declare const tx: MemoryTx;

const base = {
  tx,
  target: { id: 'mem_1' },
  affectedUser: { id: 'usr_ada' },
  changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
};

const audit = auditeur({
  database: memoryAdapter(),
  events: { MemberRoleUpdated, LoginFailed, InvoicePaid, MonitorPaused, ApiKeyCreated },
  keys: { kek: '' },
});

// The happy path, and its result.
expectTypeOf(audit.log.MemberRoleUpdated(base)).toEqualTypeOf<Promise<AuditEntry>>();

// A repeated idempotency key returns the stored entry, where erased values read as `Redacted`.
declare const entry: AuditEntry;
expectTypeOf(entry.affectedUser).toEqualTypeOf<UserView | null>();
expectTypeOf<UserView['email']>().toEqualTypeOf<string | null | Redacted>();
expectTypeOf<TargetView['name']>().toEqualTypeOf<string | null | Redacted>();
expectTypeOf(entry.origin).toEqualTypeOf<OriginView | null>();
expectTypeOf(entry.actor).toEqualTypeOf<ActorView>();
// @ts-expect-error an erased email is not a string
void entry.affectedUser?.email?.toLowerCase();

// A typo in a changes field.
// @ts-expect-error `rol` is not a field of the changes schema
void audit.log.MemberRoleUpdated({ ...base, changes: { before: null, after: { rol: 'admin' } } });

// A value outside the schema's type.
// @ts-expect-error 'owner' is not a role
void audit.log.MemberRoleUpdated({ ...base, changes: { before: null, after: { role: 'owner' } } });

// A missing transaction.
const { tx: _tx, ...withoutTx } = base;
// @ts-expect-error log() needs tx
void audit.log.MemberRoleUpdated(withoutTx);

// A standalone event does not need tx.
void audit.log.LoginFailed({ metadata: { username: 'mallory' } });

// deny() never takes a transaction: a denial commits on its own.
// @ts-expect-error tx is not accepted by deny()
void audit.deny.MemberRoleUpdated({ ...withoutTx, tx, reason: 'no' });
void audit.deny.MemberRoleUpdated({
  target: { id: 'mem_1' },
  affectedUser: { id: 'usr_ada' },
  reason: 'no',
});

// occurredAt is only for external events.
// @ts-expect-error internal events take their time from the database
void audit.log.MemberRoleUpdated({ ...base, occurredAt: new Date() });
// @ts-expect-error external events must say when the thing happened
void audit.log.InvoicePaid({ metadata: { invoiceId: 'in_1' } });
void audit.log.InvoicePaid({ occurredAt: '2026-01-31T09:15:00Z', metadata: { invoiceId: 'in_1' } });

// affectedUser follows the event's mode.
const { affectedUser: _affected, ...withoutAffected } = base;
// @ts-expect-error this event needs an affectedUser
void audit.log.MemberRoleUpdated(withoutAffected);
const withAffected = {
  tx,
  target: { id: 'm' },
  metadata: { reason: 'x' },
  affectedUser: { id: 'u' },
};

// @ts-expect-error this event has no affectedUser
void audit.log.MonitorPaused(withAffected);

// Metadata is typed by the schema: zod, valibot and arktype alike.
// @ts-expect-error reason must be a string (arktype)
void audit.log.MonitorPaused({ tx, target: { id: 'm' }, metadata: { reason: 1 } });
const badScopes = {
  tx,
  target: { id: 'k' },
  changes: { before: null, after: { scopes: [1] } },
  metadata: { token: 't', hookPath: 'p' },
};

// @ts-expect-error scopes must be strings (valibot)
void audit.log.ApiKeyCreated(badScopes);

// Privacy paths are checked against the schemas.
defineEvent('notifier.created', {
  changes: z.object({ url: z.string(), config: z.object({ token: z.string() }) }),
  metadata: z.object({ contact: z.string() }),
  privacy: {
    'changes.url': secret(),
    'changes.config.token': secret(),
    'metadata.contact': pii('actor'),
  },
});

defineEvent('notifier.deleted', {
  changes: z.object({ url: z.string() }),
  // @ts-expect-error `ur` is a typo
  privacy: { 'changes.ur': secret() },
});

defineEvent('notifier.paused', {
  // @ts-expect-error the event has no metadata schema
  privacy: { 'metadata.note': secret() },
});

// The instance types tx from its adapter.
// @ts-expect-error a plain object is not a MemoryTx
void audit.log.MemberRoleUpdated({ ...base, tx: {} });

// An event is logged by the name it has in `events`, and an instance has no other methods.
// @ts-expect-error DataExported is not in this instance's events
void audit.log.DataExported({});
// @ts-expect-error events are an object, not an array
auditeur({ database: memoryAdapter(), events: [MemberRoleUpdated], keys: { kek: '' } });
// @ts-expect-error an event handle has no log()
void MemberRoleUpdated.log(base);

// describe() never sees a secret() field: using one does not compile.
defineEvent('webhook.updated', {
  changes: z.object({ url: z.string(), name: z.string() }),
  metadata: z.object({ token: z.string(), note: z.string() }),
  privacy: { 'changes.url': secret(), 'metadata.token': secret() },
  describe: {
    en: (e) => {
      expectTypeOf(e.changes?.after?.name).toEqualTypeOf<string | undefined>();
      expectTypeOf(e.metadata.note).toEqualTypeOf<string>();
      // @ts-expect-error `url` is a secret
      void e.changes?.after?.url;
      // @ts-expect-error `token` is a secret
      void e.metadata.token;

      return [];
    },
  },
});

// audit.read.Event() types the changes of that event.
const page = await audit.read.MemberRoleUpdated({ filter: 'outcome:allowed' });

expectTypeOf(page.entries[0]!.changes!.after!.role).toEqualTypeOf<
  'viewer' | 'editor' | 'admin' | undefined
>();

// audit.read.Event() shows pii() and sensitive() fields as maybe Redacted, and secret() as masked.
const Reviewed = defineEvent('report.reviewed', {
  changes: z.object({ url: z.string(), title: z.string() }),
  metadata: z.object({
    reason: z.string(),
    note: z.string().optional(),
    owner: z.object({ email: z.string(), team: z.string() }),
    token: z.string(),
  }),
  privacy: {
    'changes.title': sensitive(),
    'changes.url': secret(),
    'metadata.reason': sensitive(),
    'metadata.note': pii('actor'),
    'metadata.owner.email': pii('actor'),
    'metadata.token': secret(),
  },
});
const reviewedAudit = auditeur({
  database: memoryAdapter(),
  events: { Reviewed },
  keys: { kek: '' },
});
const reviewed = (await reviewedAudit.read.Reviewed()).entries[0]!;

expectTypeOf(reviewed.metadata.reason).toEqualTypeOf<string | Redacted>();
expectTypeOf(reviewed.metadata.note).toEqualTypeOf<string | Redacted | undefined>();
expectTypeOf(reviewed.metadata.owner.email).toEqualTypeOf<string | Redacted>();
expectTypeOf(reviewed.metadata.owner.team).toEqualTypeOf<string>();
expectTypeOf(reviewed.metadata.token).toEqualTypeOf<MaskedSecret>();
expectTypeOf(reviewed.changes!.after!.title).toEqualTypeOf<string | Redacted | undefined>();
expectTypeOf(reviewed.changes!.after!.url).toEqualTypeOf<MaskedSecret | undefined>();
// @ts-expect-error `reason` can be Redacted
void reviewed.metadata.reason.toUpperCase();

// A marker on one key of a record: the type can't tell which key, so every value may be hidden.
const Tagged = defineEvent('report.tagged', {
  metadata: z.object({
    tags: z.record(z.string(), z.string()),
    plain: z.record(z.string(), z.string()),
  }),
  privacy: { 'metadata.tags.owner': sensitive() },
});
const taggedAudit = auditeur({
  database: memoryAdapter(),
  events: { Tagged },
  keys: { kek: '' },
});
const tagged = (await taggedAudit.read.Tagged()).entries[0]!;

expectTypeOf(tagged.metadata.tags['owner']!).toEqualTypeOf<string | Redacted>();
expectTypeOf(tagged.metadata.plain['owner']!).toEqualTypeOf<string>();

// describe() sees the same Redacted values.
defineEvent('report.described', {
  metadata: z.object({ reason: z.string(), team: z.string() }),
  privacy: { 'metadata.reason': sensitive() },
  describe: {
    en: (e) => {
      expectTypeOf(e.metadata.reason).toEqualTypeOf<string | Redacted>();
      expectTypeOf(e.metadata.team).toEqualTypeOf<string>();

      return [];
    },
  },
});
