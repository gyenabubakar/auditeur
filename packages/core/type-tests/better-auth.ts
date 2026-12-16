// Shows that `betterAuthEvents(plugins)` types the events of the plugins passed: they are
// there to log, and the events of plugins not passed are not.
import { organization, twoFactor } from 'better-auth/plugins';
import type { PoolClient } from 'pg';
import { MemberRoleUpdated } from '~/_test/events.ts';
import { auditeur } from '~/auditeur.ts';
import { auditeur as auditeurPlugin, betterAuthEvents } from '~/integrations/better-auth/index.ts';
import type { DatabaseAdapter } from '~/adapter.ts';
import type { PluginLike } from '~/integrations/better-auth/index.ts';

declare const database: DatabaseAdapter<null>;

const plugins = [twoFactor(), organization()];
const audit = auditeur({
  database,
  events: { ...betterAuthEvents(plugins), MemberRoleUpdated },
  keys: { kek: '' },
});

void audit.log.AuthLoginSucceeded({ metadata: { method: 'password' } });
void audit.read.AuthMfaEnabled();
void audit.read.WorkspaceCreated();
void audit.read.MemberRoleUpdated();

// @ts-expect-error the passkey plugin was not passed
void audit.read.AuthPasskeyAdded();

// Teams depend on the organization plugin's options, so they may be missing.
void audit.read.TeamCreated?.();

const none = auditeur({ database, events: betterAuthEvents(), keys: { kek: '' } });

void none.read.AuthLogout();

// @ts-expect-error no organization plugin
void none.read.WorkspaceCreated();

// The plugin's `transaction` must open the transaction of the instance's adapter.
declare const pgDatabase: DatabaseAdapter<PoolClient>;
declare const client: PoolClient;
const pgAudit = auditeur({ database: pgDatabase, events: betterAuthEvents(), keys: { kek: '' } });

auditeurPlugin({ audit: pgAudit, tenantId: 't', transaction: (write) => write(client) });

// @ts-expect-error a number is not the adapter's PoolClient
auditeurPlugin({ audit: pgAudit, tenantId: 't', transaction: (write) => write(42) });

// An optional event keeps its own input type.
void audit.log.TeamCreated?.({ tx: null, target: { id: 'team_1' } });

// Plugins only known as `PluginLike[]`: every plugin's events may be there.
declare const unknownPlugins: PluginLike[];
const loose = auditeur({ database, events: betterAuthEvents(unknownPlugins), keys: { kek: '' } });

void loose.read.WorkspaceCreated?.();
