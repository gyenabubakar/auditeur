import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import type { AuditWriter } from '~/auditeur-types.ts';
import type { ActorInput } from '~/events/index.ts';

/**
 * The query fixture: a small workspace's year of audit entries, written with fixed times
 * (`source: 'external'`), so every filter below has one right answer on every adapter.
 */
const EXTERNAL = { source: 'external', standalone: true } as const;

const RoleChanged = defineEvent('member.role_updated', {
  ...EXTERNAL,
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: v.object({ role: v.string() }),
});
const MemberRemoved = defineEvent('member.removed', {
  ...EXTERNAL,
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
});
const KeyRevoked = defineEvent('api_key.revoked', { ...EXTERNAL, target: 'api_key' });
const ReportExported = defineEvent('data.exported', { ...EXTERNAL, target: 'report' });
const LoginFailed = defineEvent('auth.login_failed', {
  ...EXTERNAL,
  affectedUser: 'required',
});
const SettingsUpdated = defineEvent('workspace.settings_updated', {
  ...EXTERNAL,
  target: 'workspace',
  // Partial: a side holds only the settings that changed.
  changes: v.partial(v.object({ plan: v.string(), seats: v.number() })),
});

export const FIXTURE_EVENTS = [
  RoleChanged,
  MemberRemoved,
  KeyRevoked,
  ReportExported,
  LoginFailed,
  SettingsUpdated,
];

export const FIXTURE_TENANT = 'tenant_fixture';
export const OTHER_TENANT = 'tenant_other';

const ADA = { id: 'usr_ada', email: 'ada@acme.test', name: 'Ada' };
const BOB = { id: 'usr_bob', email: 'bob@acme.test', name: 'Bob' };
const TOM = { id: 'usr_tom', email: 'tom@acme.test', name: 'Tom' };
const SAM = { id: 'usr_sam', email: 'sam@support.test', name: 'Sam' };

const AS_ADA: ActorInput = { type: 'user', user: ADA };
const AS_BOB: ActorInput = { type: 'user', user: BOB };
const AS_KEY: ActorInput = {
  type: 'api_key',
  key: { id: 'key_ci', name: 'CI deploy key', prefix: 'ak_ci' },
  issuedBy: ADA,
};

const AS_BILLING: ActorInput = { type: 'system', name: 'billing' };
const AS_ASSISTANT: ActorInput = { type: 'agent', name: 'assistant', onBehalfOf: ADA };
const AS_SUPPORT: ActorInput = { type: 'impersonation', operator: SAM, subject: TOM };
const AS_ANONYMOUS: ActorInput = { type: 'anonymous' };

interface Row {
  tenantId?: string;
  actor: ActorInput;
  country: string | null;
  requestId: string;
  write(audit: AuditWriter<unknown>, occurredAt: string): Promise<unknown>;
  at: string;
}

function member(user: typeof BOB) {
  return { target: { id: user.id, name: user.name }, affectedUser: user };
}

function role(before: string, after: string) {
  return { changes: { fields: ['role'], before: { role: before }, after: { role: after } } };
}

/** The entries, oldest first. The comments number them for the answers below. */
const ROWS: Row[] = [
  // 1
  {
    at: '2026-01-05T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r1',
    write: (audit, at) =>
      audit.log(RoleChanged, { ...member(BOB), ...role('viewer', 'editor'), occurredAt: at }),
  },
  // 2
  {
    at: '2026-01-20T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r2',
    write: (audit, at) =>
      audit.log(RoleChanged, { ...member(TOM), ...role('viewer', 'admin'), occurredAt: at }),
  },
  // 3
  {
    at: '2026-02-02T09:00:00.000Z',
    actor: AS_BOB,
    country: 'US',
    requestId: 'r3',
    write: (audit, at) =>
      audit.log(RoleChanged, { ...member(TOM), ...role('admin', 'viewer'), occurredAt: at }),
  },
  // 4: denied
  {
    at: '2026-02-10T09:00:00.000Z',
    actor: AS_BOB,
    country: 'US',
    requestId: 'r4',
    write: (audit, at) =>
      audit.deny(RoleChanged, { ...member(ADA), reason: 'not an admin', occurredAt: at }),
  },
  // 5
  {
    at: '2026-02-14T09:00:00.000Z',
    actor: AS_KEY,
    country: 'GH',
    requestId: 'r5',
    write: (audit, at) =>
      audit.log(KeyRevoked, { target: { id: 'key_old', name: 'old key' }, occurredAt: at }),
  },
  // 6
  {
    at: '2026-02-28T09:00:00.000Z',
    actor: AS_BILLING,
    country: null,
    requestId: 'r6',
    write: (audit, at) =>
      audit.log(SettingsUpdated, {
        target: { id: 'ws_acme', name: 'Acme' },
        changes: {
          fields: ['plan', 'seats'],
          before: { plan: 'free', seats: 3 },
          after: { plan: 'team', seats: 10 },
        },
        occurredAt: at,
      }),
  },
  // 7
  {
    at: '2026-03-01T09:00:00.000Z',
    actor: AS_ASSISTANT,
    country: 'GH',
    requestId: 'r7',
    write: (audit, at) =>
      audit.log(ReportExported, { target: { id: 'report_q1', name: 'Q1' }, occurredAt: at }),
  },
  // 8
  {
    at: '2026-03-03T09:00:00.000Z',
    actor: AS_SUPPORT,
    country: 'US',
    requestId: 'r8',
    write: (audit, at) =>
      audit.log(SettingsUpdated, {
        target: { id: 'ws_acme', name: 'Acme' },
        changes: { fields: ['seats'], before: { seats: 10 }, after: { seats: 12 } },
        occurredAt: at,
      }),
  },
  // 9, 10, 11: denied logins, two in one request
  ...['2026-03-09T09:00:00.000Z', '2026-03-09T09:00:01.000Z', '2026-03-10T09:00:00.000Z'].map(
    (at, index): Row => ({
      at,
      actor: AS_ANONYMOUS,
      country: 'DE',
      requestId: index < 2 ? 'r9' : 'r10',
      write: (audit, time) =>
        audit.deny(LoginFailed, { affectedUser: TOM, reason: 'bad password', occurredAt: time }),
    }),
  ),
  // 12
  {
    at: '2026-03-15T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r11',
    write: (audit, at) => audit.log(MemberRemoved, { ...member(TOM), occurredAt: at }),
  },
  // 13: the last millisecond of March
  {
    at: '2026-03-31T23:59:59.999Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r12',
    write: (audit, at) =>
      audit.log(ReportExported, { target: { id: 'report_march', name: 'March' }, occurredAt: at }),
  },
  // 14: denied
  {
    at: '2026-04-01T09:00:00.000Z',
    actor: AS_BOB,
    country: 'US',
    requestId: 'r13',
    write: (audit, at) =>
      audit.deny(ReportExported, {
        target: { id: 'report_april', name: 'April' },
        reason: 'no export permission',
        occurredAt: at,
      }),
  },
  // 15
  {
    at: '2026-04-02T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r14',
    write: (audit, at) =>
      audit.log(KeyRevoked, { target: { id: 'key_ci', name: 'CI deploy key' }, occurredAt: at }),
  },
  // 16
  {
    at: '2026-04-15T09:00:00.000Z',
    actor: AS_KEY,
    country: 'GH',
    requestId: 'r15',
    write: (audit, at) =>
      audit.log(SettingsUpdated, {
        target: { id: 'ws_acme', name: 'Acme' },
        changes: { fields: ['plan'], before: { plan: 'team' }, after: { plan: 'business' } },
        occurredAt: at,
      }),
  },
  // In another tenant: never counted below.
  {
    tenantId: OTHER_TENANT,
    at: '2026-03-05T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r1',
    write: (audit, at) =>
      audit.log(RoleChanged, { ...member(BOB), ...role('viewer', 'admin'), occurredAt: at }),
  },
];

/** The part of an instance the fixture writes through. */
interface Binder {
  bind(context: object): AuditWriter<unknown>;
}

/** A question an auditor asks, as a filter, and its answer on the fixture tenant. */
interface Question {
  question: string;
  filter: string;
  count: number;
}

/** Writes the fixture through an instance, one entry per context. */
export async function writeFixture(audit: Binder): Promise<void> {
  for (const row of ROWS) {
    await row.write(
      audit.bind({
        tenantId: row.tenantId ?? FIXTURE_TENANT,
        actor: row.actor,
        requestId: row.requestId,
        origin: { country: row.country, ip: '203.0.113.9' },
      }),
      row.at,
    );
  }
}

/** Questions an auditor asks of the fixture tenant, as filters, with their answers. */
export const QUESTIONS: readonly Question[] = [
  { question: 'Every change to members', filter: 'action:member.*', count: 5 },
  {
    question: 'Role changes someone was refused',
    filter: 'action:member.role_updated outcome:denied',
    count: 1,
  },
  { question: 'Everything refused', filter: 'outcome:denied', count: 5 },
  { question: "Ada's actions, found by her email", filter: 'actor:ada@acme.test', count: 6 },
  { question: "Bob's actions, by id", filter: 'actor:usr_bob', count: 3 },
  { question: 'What API keys did', filter: 'actor_type:api_key', count: 2 },
  { question: 'What support did as someone else', filter: 'actor_type:impersonation', count: 1 },
  { question: 'Everything that touched Tom', filter: 'affected_user:tom@acme.test', count: 6 },
  { question: 'Everything on API keys', filter: 'target:api_key', count: 2 },
  { question: 'Everything on one key', filter: 'target:key_ci', count: 1 },
  { question: 'Every change to seats', filter: 'changed:seats', count: 2 },
  { question: 'Every role change', filter: 'changed:role', count: 3 },
  { question: 'Everything from Germany', filter: 'country:DE', count: 3 },
  { question: 'Everything in one request', filter: 'request_id:r9', count: 2 },
  { question: 'March', filter: 'created:2026-03', count: 7 },
  {
    question: 'Mid-February to the start of March',
    filter: 'created:2026-02-10..2026-03-01',
    count: 4,
  },
  { question: 'April', filter: 'created:2026-04', count: 3 },
  {
    question: 'Exports and key revocations',
    filter: 'action:data.* action:api_key.*',
    count: 5,
  },
  {
    question: 'Refused, from Germany, on one day',
    filter: 'outcome:denied country:DE created:2026-03-10',
    count: 1,
  },
  { question: 'Someone with no entries', filter: 'actor:nobody@acme.test', count: 0 },
];

export const FIXTURE_SIZE = 16;
