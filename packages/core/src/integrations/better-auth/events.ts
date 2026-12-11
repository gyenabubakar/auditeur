import {
  ApiKeyCreated,
  ApiKeyExpired,
  ApiKeyRevoked,
  ApiKeyScopesUpdated,
  ApiKeyUpdated,
} from '~/catalog/api-keys.ts';
import {
  AuthAccountLinked,
  AuthAccountUnlinked,
  AuthEmailChanged,
  AuthLoginBlocked,
  AuthLoginFailed,
  AuthLoginSucceeded,
  AuthLogout,
  AuthMfaBackupCodesRegenerated,
  AuthMfaDisabled,
  AuthMfaEnabled,
  AuthPasskeyAdded,
  AuthPasskeyRemoved,
  AuthPasskeyRenamed,
  AuthPasswordChanged,
  AuthPhoneNumberChanged,
  AuthSessionsRevoked,
  AuthSsoDisabled,
  AuthSsoDomainVerified,
  AuthSsoEnabled,
  AuthSsoUpdated,
  AuthUserCreated,
  AuthUserDeleted,
  AuthUsernameChanged,
} from '~/catalog/auth.ts';
import { ImpersonationEnded, ImpersonationStarted } from '~/catalog/impersonation.ts';
import {
  MemberInvitationCanceled,
  MemberInvitationRejected,
  MemberInvited,
  MemberJoined,
  MemberRemoved,
  MemberRoleUpdated,
} from '~/catalog/members.ts';
import { RoleCreated, RoleDeleted, RoleUpdated } from '~/catalog/roles.ts';
import {
  TeamCreated,
  TeamDeleted,
  TeamMemberAdded,
  TeamMemberRemoved,
  TeamUpdated,
} from '~/catalog/teams.ts';
import { UserBanned, UserRoleUpdated, UserUnbanned } from '~/catalog/users.ts';
import {
  WorkspaceCreated,
  WorkspaceDeleted,
  WorkspaceRenamed,
  WorkspaceSettingsUpdated,
} from '~/catalog/workspace.ts';
import type { EventHandle } from '~/events/types.ts';

/** The part of a better-auth plugin this reads: its id, and the options it was given. */
export interface PluginLike {
  id: string;
  options?: unknown;
}

/** Which of better-auth's plugins the app uses, among those the auditeur plugin logs. */
export interface Groups {
  twoFactor: boolean;
  admin: boolean;
  organization: boolean;
  teams: boolean;
  roles: boolean;
  passkey: boolean;
  apiKey: boolean;
  sso: boolean;
  username: boolean;
  phoneNumber: boolean;
}

const CORE = [
  AuthLoginSucceeded,
  AuthLoginFailed,
  AuthLogout,
  AuthPasswordChanged,
  AuthSessionsRevoked,
  AuthUserCreated,
  AuthUserDeleted,
  AuthEmailChanged,
  AuthAccountLinked,
  AuthAccountUnlinked,
] as const;

const TWO_FACTOR = [
  AuthMfaEnabled,
  AuthMfaDisabled,
  AuthMfaBackupCodesRegenerated,
  AuthLoginBlocked,
] as const;

const ADMIN = [
  ImpersonationStarted,
  ImpersonationEnded,
  UserRoleUpdated,
  UserBanned,
  UserUnbanned,
] as const;

const ORGANIZATION = [
  WorkspaceCreated,
  WorkspaceRenamed,
  WorkspaceSettingsUpdated,
  WorkspaceDeleted,
  MemberInvited,
  MemberInvitationRejected,
  MemberInvitationCanceled,
  MemberJoined,
  MemberRoleUpdated,
  MemberRemoved,
] as const;

const TEAMS = [TeamCreated, TeamUpdated, TeamDeleted, TeamMemberAdded, TeamMemberRemoved] as const;

const ROLES = [RoleCreated, RoleUpdated, RoleDeleted] as const;

const PASSKEY = [AuthPasskeyAdded, AuthPasskeyRenamed, AuthPasskeyRemoved] as const;

const API_KEY = [
  ApiKeyCreated,
  ApiKeyUpdated,
  ApiKeyScopesUpdated,
  ApiKeyRevoked,
  ApiKeyExpired,
] as const;

const SSO = [AuthSsoEnabled, AuthSsoUpdated, AuthSsoDomainVerified, AuthSsoDisabled] as const;

export function groupsOf(plugins: readonly PluginLike[]): Groups {
  const organization = plugins.find((plugin) => plugin.id === 'organization');
  const options = (organization?.options ?? {}) as {
    teams?: { enabled?: boolean };
    dynamicAccessControl?: { enabled?: boolean };
  };

  function has(id: string): boolean {
    return plugins.some((plugin) => plugin.id === id);
  }

  return {
    twoFactor: has('two-factor'),
    admin: has('admin'),
    organization: organization !== undefined,
    teams: options.teams?.enabled === true,
    roles: options.dynamicAccessControl?.enabled === true,
    passkey: has('passkey'),
    apiKey: has('api-key'),
    sso: has('sso'),
    username: has('username'),
    phoneNumber: has('phone-number'),
  };
}

/**
 * The events the `auditeur()` plugin writes, for the better-auth plugins you use: pass the
 * same plugins you give better-auth, and put the result in `auditeur({ events })`.
 *
 * ```ts
 * const plugins = [twoFactor(), organization()];
 * const audit = auditeur({ events: [...betterAuthEvents(plugins), ...yours], ... });
 * const auth = betterAuth({ plugins: [...plugins, auditeur({ audit, ... })] });
 * ```
 */
export function betterAuthEvents(plugins: readonly PluginLike[] = []): EventHandle[] {
  const groups = groupsOf(plugins);

  return [
    ...CORE,
    ...(groups.twoFactor ? TWO_FACTOR : []),
    ...(groups.admin ? ADMIN : []),
    ...(groups.organization ? ORGANIZATION : []),
    ...(groups.teams ? TEAMS : []),
    ...(groups.roles ? ROLES : []),
    ...(groups.passkey ? PASSKEY : []),
    ...(groups.apiKey ? API_KEY : []),
    ...(groups.sso ? SSO : []),
    ...(groups.username ? [AuthUsernameChanged] : []),
    ...(groups.phoneNumber ? [AuthPhoneNumberChanged] : []),
  ];
}
