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
  AuthPasswordChanged,
  AuthSessionsRevoked,
  AuthUserCreated,
  AuthUserDeleted,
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

export function groupsOf(plugins: readonly PluginLike[]): Groups {
  const organization = plugins.find((plugin) => plugin.id === 'organization');
  const options = (organization?.options ?? {}) as {
    teams?: { enabled?: boolean };
    dynamicAccessControl?: { enabled?: boolean };
  };

  return {
    twoFactor: plugins.some((plugin) => plugin.id === 'two-factor'),
    admin: plugins.some((plugin) => plugin.id === 'admin'),
    organization: organization !== undefined,
    teams: options.teams?.enabled === true,
    roles: options.dynamicAccessControl?.enabled === true,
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
  ];
}
