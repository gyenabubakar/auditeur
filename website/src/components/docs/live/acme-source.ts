import { toDTOPage } from 'auditeur';
import { ApiKeyCreated, ApiKeyRevoked } from 'auditeur/events/api-keys';
import { AuthLoginFailed } from 'auditeur/events/auth';
import { MemberRemoved, MemberRoleUpdated } from 'auditeur/events/members';
import { createTestAudit } from 'auditeur/testing';
import type { ActorInput, AuditSource } from 'auditeur';

/*
 * The docs' Acme, written into a real Auditeur in the browser (the memory adapter of auditeur/testing): real
 * queries, real descriptions, real masking through `authorize`. Ada is an admin and reads names, Jon is an editor
 * and reads them masked, and Sam is a member, who may not read the log.
 */
export type Reader = 'ada' | 'jon' | 'sam';

const TENANT = 'tenant_acme';
const ADA = { id: 'usr_ada', email: 'ada@acme.dev', name: 'Ada Moreau' };
const LIN = { id: 'usr_lin', email: 'lin@acme.dev', name: 'Lin Park' };
const SAM = { id: 'usr_sam', email: 'sam@acme.dev', name: 'Sam Okafor' };
const JON = { id: 'usr_jon', email: 'jon@acme.dev', name: 'Jon Reyes' };
const KOFI = { id: 'usr_kofi', email: 'kofi@acme.dev', name: 'Kofi Mensah' };
const ROLES: Record<string, string> = { usr_ada: 'admin', usr_jon: 'editor', usr_sam: 'member' };
const READERS: Record<Reader, typeof ADA> = { ada: ADA, jon: JON, sam: SAM };

function asUser(user: typeof ADA): ActorInput {
  return { type: 'user', user };
}

const ciDeploy: ActorInput = {
  type: 'api_key',
  key: { id: 'key_ci', name: 'ci-deploy', prefix: 'ak_ci' },
  issuedBy: ADA,
};

const QUESTIONS = [
  { question: 'Every change to members', filter: 'action:member.*' },
  { question: 'Everything refused', filter: 'outcome:denied' },
  { question: 'Everything API keys did', filter: 'actor_type:api_key' },
];

async function write() {
  // Internal events take their time from the database clock, so the clock is moved before each write.
  let now = new Date('2026-12-10T09:20:47.000Z');
  function at(iso: string) {
    now = new Date(iso);
  }

  const audit = createTestAudit({
    clock: () => now,
    events: [MemberRoleUpdated, MemberRemoved, ApiKeyCreated, ApiKeyRevoked, AuthLoginFailed],
    authorize: (context) => {
      const actor = context.reader?.actor;
      let id: string | undefined;
      if (actor?.type === 'user') id = 'user' in actor ? actor.user.id : actor.id;

      const role = id === undefined ? undefined : ROLES[id];

      if (role === 'admin') return { allow: true, pii: 'decrypt' };

      if (role === 'editor') return { allow: true, pii: 'mask' };

      return { allow: false };
    },
  });

  function as(actor: ActorInput, requestId: string) {
    return audit.bind({
      tenantId: TENANT,
      actor,
      requestId,
      origin: { country: 'GH', ip: '203.0.113.9' },
    });
  }

  // The memory database takes any object as the app's transaction (createTestAudit sets acceptAnyTx), but its
  // MemoryTx type is not exported.
  const tx = {} as never;

  await as(asUser(ADA), 'req_1a').log(ApiKeyCreated, {
    tx,
    target: { id: 'key_ci', name: 'ci-deploy' },
    changes: {
      before: null,
      after: { name: 'ci-deploy', scopes: ['deploy:write'], expiresAt: null },
    },
  });
  at('2026-12-10T10:14:03.000Z');
  await as(asUser(SAM), 'req_2b').deny(MemberRoleUpdated, {
    target: { id: LIN.id, name: LIN.name },
    affectedUser: LIN,
    changes: { before: { role: 'editor' }, after: { role: 'admin' } },
    reason: 'only admins change roles',
  });
  at('2026-12-10T14:51:12.000Z');
  await as(ciDeploy, 'req_3c').log(ApiKeyRevoked, {
    tx,
    target: { id: 'key_old', name: 'old-deploy' },
  });

  at('2026-12-10T16:05:51.000Z');
  await as(asUser(ADA), 'req_4d').log(MemberRemoved, {
    tx,
    target: { id: KOFI.id, name: KOFI.name },
    affectedUser: KOFI,
    metadata: { reason: 'left the company' },
  });
  at('2026-12-10T16:42:07.000Z');
  await as(asUser(ADA), 'req_7Hq2cXv').log(MemberRoleUpdated, {
    tx,
    target: { id: LIN.id, name: LIN.name },
    affectedUser: LIN,
    changes: { before: { role: 'editor' }, after: { role: 'admin' } },
  });
  at('2026-12-10T16:50:00.000Z');

  return audit;
}

let written: ReturnType<typeof write> | undefined;

/** A source that reads Acme's log as `reader`, as a server route would after checking the session. */
export function acmeSource(reader: Reader): AuditSource {
  written ??= write();

  // A browser has no AsyncLocalStorage, so the reader is bound, as in the writes above.
  const bound = written.then((audit) =>
    audit.bind({ tenantId: TENANT, actor: asUser(READERS[reader]) }),
  );

  return {
    query: async (input) => toDTOPage(await (await bound).query(input)),
    export: async (input) => (await bound).exportStream(input),
    presets: async () => QUESTIONS,
  };
}
