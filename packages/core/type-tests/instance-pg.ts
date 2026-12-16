// Shows that an instance types its methods from `events`: one per event, by its name, with `tx`
// typed by the adapter's transaction and `read` typed by the event.
import type { PoolClient } from 'pg';
import { LoginFailed, MemberRoleUpdated } from '~/_test/events.ts';
import { auditeur } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { auditToolCall } from '~/integrations/agents/index.ts';
import { createTestAudit } from '~/testing/index.ts';
import type { DatabaseAdapter } from '~/adapter.ts';
import type { Auditeur, AuditWriter } from '~/auditeur-types.ts';

declare const database: DatabaseAdapter<PoolClient>;
declare const client: PoolClient;

const audit = auditeur({ database, events: { MemberRoleUpdated, LoginFailed }, keys: { kek: '' } });

const input = {
  target: { id: 'mem_1' },
  affectedUser: { id: 'usr_ada' },
  changes: diff({ role: 'viewer' as const }, { role: 'admin' as const }),
};

void audit.log.MemberRoleUpdated({ ...input, tx: client });
void audit.bind({ tenantId: 't_1' }).log.MemberRoleUpdated({ ...input, tx: client });
void audit.deny.MemberRoleUpdated({ ...input, reason: 'not an admin' });
void audit.stage.MemberRoleUpdated(input);
void audit.log.LoginFailed({ metadata: { username: 'ada' } });

// @ts-expect-error a plain object is not a pg PoolClient
void audit.log.MemberRoleUpdated({ ...input, tx: {} });

// @ts-expect-error tx is required
void audit.log.MemberRoleUpdated(input);

const badRole = diff({ role: 'x' }, { role: 'y' });

// @ts-expect-error the role is one of the schema's values
void audit.log.MemberRoleUpdated({ ...input, changes: badRole, tx: client });

// @ts-expect-error an event not in `events` has no method
void audit.log.MemberRemoved({ tx: client });

// @ts-expect-error the old call style is gone
void audit.log(MemberRoleUpdated, { ...input, tx: client });

async function read(): Promise<void> {
  const all = await audit.query({ limit: 10 });
  const typed = await audit.read.MemberRoleUpdated({ limit: 10 });

  void all.entries[0]?.changes;
  void typed.entries[0]?.changes?.after?.role;

  // @ts-expect-error `role` is the only field of this event's changes
  void typed.entries[0]?.changes?.after?.name;
}

// The integrations take any instance, whatever its events.
void auditToolCall(audit, { tool: 'search' }, () => 1);

// An instance is still an `Auditeur` for code that does not care about its events.
const generic: Auditeur<PoolClient> = audit;

// Code that takes the write methods gets the app's instance, or a test instance with its events.
const events = { MemberRoleUpdated, LoginFailed };

function changeRole(writer: AuditWriter<PoolClient, typeof events>): Promise<unknown> {
  return writer.log.MemberRoleUpdated({ ...input, tx: client });
}

void changeRole(audit);
void changeRole(createTestAudit({ events }));

export { generic, read };
