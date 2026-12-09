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
import {
  WorkspaceCreated,
  WorkspaceDeleted,
  WorkspaceRenamed,
  WorkspaceSettingsUpdated,
} from '~/catalog/workspace.ts';
import { diff } from '~/diff.ts';
import {
  bodyOf,
  isObject,
  on,
  requestState,
  returnedOf,
  sessionOf,
  userByEmail,
  userById,
  userRef,
} from './record.ts';
import type { Ctx, Hook, Write } from './record.ts';

type Row = Record<string, unknown> & { id: string };

const P = '/organization';

/**
 * The organization plugin keeps its tables out of better-auth's database hooks, so each change
 * is read from what its endpoint answered. The tenant of each entry is the organization:
 * `tenantId` gets it as `organizationId`.
 */
export function organizationHooks(write: Write): { before: Hook[]; after: Hook[] } {
  return {
    before: [
      on([`${P}/update`], async (ctx) => {
        const body = bodyOf(ctx);
        const id = stringOf(body.organizationId) ?? (await activeOrganization(ctx));

        if (id !== null) await remember(ctx, 'organization', id);
      }),
      on([`${P}/update-member-role`], async (ctx) => {
        const id = stringOf(bodyOf(ctx).memberId);

        if (id !== null) await remember(ctx, 'member', id);
      }),
    ],
    after: [
      on([`${P}/create`], async (ctx) => {
        const org = returnedOf<Row>(ctx);

        if (org === null) return;

        await write(ctx, WorkspaceCreated, { organizationId: org.id, target: targetOf(org) });
      }),
      on([`${P}/update`], async (ctx) => {
        const org = returnedOf<Row>(ctx);
        const old = requestState(ctx).get('organization') as Row | undefined;

        if (org === null || old === undefined) return;

        const entry = { organizationId: org.id, target: targetOf(org) };

        if (old.name !== org.name) {
          await write(ctx, WorkspaceRenamed, {
            ...entry,
            changes: { before: { name: old.name }, after: { name: org.name } },
          });
        }

        const data = bodyOf(ctx).data;
        const keys = isObject(data) ? Object.keys(data).filter((key) => key !== 'name') : [];
        const changes = diff(pick(withMetadata(old), keys), pick(withMetadata(org), keys));

        if (changes !== null && changes.fields.length > 0) {
          await write(ctx, WorkspaceSettingsUpdated, { ...entry, changes });
        }
      }),
      on([`${P}/delete`], async (ctx) => {
        const org = returnedOf<Row>(ctx);

        if (org === null) return;

        await write(ctx, WorkspaceDeleted, {
          organizationId: org.id,
          target: targetOf(org),
          metadata: {},
        });
      }),
      on([`${P}/remove-member`, `${P}/leave`], async (ctx) => {
        const returned = returnedOf<Row & { member?: Row }>(ctx);
        const member = ctx.path === `${P}/leave` ? returned : (returned?.member ?? null);

        if (member === null) return;

        const user = await userById(ctx, String(member.userId));

        if (user === null) return;

        await write(ctx, MemberRemoved, {
          organizationId: String(member.organizationId),
          target: { id: member.id, name: user.name ?? null },
          affectedUser: user,
          metadata: ctx.path === `${P}/leave` ? { reason: 'left' } : {},
        });
      }),
      on([`${P}/update-member-role`], async (ctx) => {
        const member = returnedOf<Row>(ctx);
        const old = requestState(ctx).get('member') as Row | undefined;

        if (member === null) return;

        const user = await userById(ctx, String(member.userId));

        if (user === null) return;

        await write(ctx, MemberRoleUpdated, {
          organizationId: String(member.organizationId),
          target: { id: member.id, name: user.name ?? null },
          affectedUser: user,
          changes: {
            before: old === undefined ? null : { role: roleOf(old.role) },
            after: { role: roleOf(member.role) },
          },
        });
      }),
      on([`${P}/invite-member`], async (ctx) => {
        const invitation = returnedOf<Row>(ctx);

        if (invitation === null) return;

        const email = String(invitation.email);

        await write(ctx, MemberInvited, {
          organizationId: String(invitation.organizationId),
          target: { id: invitation.id },
          affectedUser: await userByEmail(ctx, email),
          metadata: { email, role: roleOf(invitation.role) },
        });
      }),
      on([`${P}/accept-invitation`], async (ctx) => {
        const returned = returnedOf<{ invitation?: Row; member?: Row }>(ctx);
        const user = (await sessionOf(ctx))?.user;

        if (returned?.member === undefined || returned.invitation === undefined || !user) return;

        const affectedUser = userRef(user);

        await write(ctx, MemberJoined, {
          organizationId: String(returned.member.organizationId),
          target: { id: returned.member.id, name: affectedUser.name ?? null },
          affectedUser,
          metadata: { role: roleOf(returned.member.role), invitationId: returned.invitation.id },
        });
      }),
      on([`${P}/reject-invitation`], async (ctx) => {
        const invitation = returnedOf<{ invitation?: Row }>(ctx)?.invitation;

        if (invitation === undefined) return;

        await write(ctx, MemberInvitationRejected, {
          organizationId: String(invitation.organizationId),
          target: { id: invitation.id },
        });
      }),
      on([`${P}/cancel-invitation`], async (ctx) => {
        const invitation = returnedOf<Row>(ctx);

        if (invitation === null) return;

        const email = String(invitation.email);

        await write(ctx, MemberInvitationCanceled, {
          organizationId: String(invitation.organizationId),
          target: { id: invitation.id },
          affectedUser: await userByEmail(ctx, email),
          metadata: { email },
        });
      }),
    ],
  };
}

export function teamHooks(write: Write): { before: Hook[]; after: Hook[] } {
  return {
    before: [
      on([`${P}/update-team`, `${P}/remove-team`, `${P}/remove-team-member`], async (ctx) => {
        const id = stringOf(bodyOf(ctx).teamId);

        if (id !== null) await remember(ctx, 'team', id);
      }),
    ],
    after: [
      on([`${P}/create-team`], async (ctx) => {
        const team = returnedOf<Row>(ctx);

        if (team === null) return;

        await write(ctx, TeamCreated, {
          organizationId: String(team.organizationId),
          target: targetOf(team),
        });
      }),
      on([`${P}/update-team`], async (ctx) => {
        const team = returnedOf<Row>(ctx);
        const old = requestState(ctx).get('team') as Row | undefined;
        const data = bodyOf(ctx).data;

        if (team === null || old === undefined) return;

        const changes = diff(
          pick(old, isObject(data) ? Object.keys(data) : []),
          pick(team, isObject(data) ? Object.keys(data) : []),
        );

        if (changes === null || changes.fields.length === 0) return;

        await write(ctx, TeamUpdated, {
          organizationId: String(team.organizationId),
          target: targetOf(team),
          changes,
        });
      }),
      on([`${P}/remove-team`], async (ctx) => {
        const team = requestState(ctx).get('team') as Row | undefined;

        if (returnedOf(ctx) === null || team === undefined) return;

        await write(ctx, TeamDeleted, {
          organizationId: String(team.organizationId),
          target: targetOf(team),
        });
      }),
      on([`${P}/add-team-member`], async (ctx) => {
        const teamMember = returnedOf<Row>(ctx);

        if (teamMember === null) return;

        const team = await find(ctx, 'team', String(teamMember.teamId));
        const user = await userById(ctx, String(teamMember.userId));

        if (team === null || user === null) return;

        await write(ctx, TeamMemberAdded, {
          organizationId: String(team.organizationId),
          target: targetOf(team),
          affectedUser: user,
        });
      }),
      on([`${P}/remove-team-member`], async (ctx) => {
        const team = requestState(ctx).get('team') as Row | undefined;
        const userId = stringOf(bodyOf(ctx).userId);
        const user = userId === null ? null : await userById(ctx, userId);

        if (returnedOf(ctx) === null || team === undefined || user === null) return;

        await write(ctx, TeamMemberRemoved, {
          organizationId: String(team.organizationId),
          target: targetOf(team),
          affectedUser: user,
        });
      }),
    ],
  };
}

export function roleHooks(write: Write): { before: Hook[]; after: Hook[] } {
  return {
    before: [
      on([`${P}/update-role`, `${P}/delete-role`], async (ctx) => {
        const role = await findRole(ctx);

        if (role !== null) requestState(ctx).set('role', role);
      }),
    ],
    after: [
      on([`${P}/create-role`], async (ctx) => {
        const role = returnedOf<{ roleData?: Row }>(ctx)?.roleData;

        if (role === undefined) return;

        await write(ctx, RoleCreated, {
          organizationId: String(role.organizationId),
          target: { id: role.id, name: String(role.role) },
          metadata: { permission: permissionOf(role.permission) },
        });
      }),
      on([`${P}/update-role`], async (ctx) => {
        const role = returnedOf<{ roleData?: Row }>(ctx)?.roleData;
        const old = requestState(ctx).get('role') as Row | undefined;

        if (role === undefined || old === undefined) return;

        const changes = diff(
          { role: old.role, permission: permissionOf(old.permission) },
          { role: role.role, permission: permissionOf(role.permission) },
        );

        if (changes === null || changes.fields.length === 0) return;

        await write(ctx, RoleUpdated, {
          organizationId: String(role.organizationId),
          target: { id: role.id, name: String(role.role) },
          changes,
        });
      }),
      on([`${P}/delete-role`], async (ctx) => {
        const role = requestState(ctx).get('role') as Row | undefined;

        if (returnedOf(ctx)?.success !== true || role === undefined) return;

        await write(ctx, RoleDeleted, {
          organizationId: String(role.organizationId),
          target: { id: role.id, name: String(role.role) },
        });
      }),
    ],
  };
}

async function find(ctx: Ctx, model: string, id: string): Promise<Row | null> {
  return (
    (await ctx.context.adapter.findOne<Row>({ model, where: [{ field: 'id', value: id }] })) ?? null
  );
}

async function remember(ctx: Ctx, model: string, id: string): Promise<void> {
  const row = await find(ctx, model, id);

  if (row !== null) requestState(ctx).set(model, row);
}

/** A role by id, or by name in the organization of the request. */
async function findRole(ctx: Ctx): Promise<Row | null> {
  const body = bodyOf(ctx);
  const id = stringOf(body.roleId);

  if (id !== null) return find(ctx, 'organizationRole', id);

  const name = stringOf(body.roleName);
  const organizationId = stringOf(body.organizationId) ?? (await activeOrganization(ctx));

  if (name === null || organizationId === null) return null;

  const row = await ctx.context.adapter.findOne<Row>({
    model: 'organizationRole',
    where: [
      { field: 'role', value: name.trim().toLowerCase() },
      { field: 'organizationId', value: organizationId },
    ],
  });

  return row ?? null;
}

/** In a `before` hook the endpoint has not read the session yet: `sessionOf` reads it. */
async function activeOrganization(ctx: Ctx): Promise<string | null> {
  const session = (await sessionOf(ctx))?.session as { activeOrganizationId?: unknown } | undefined;

  return stringOf(session?.activeOrganizationId);
}

function targetOf(row: Row): { id: string; name: string | null } {
  return { id: row.id, name: typeof row.name === 'string' ? row.name : null };
}

/** A role as one string: better-auth keeps several roles as `admin,member`. */
function roleOf(role: unknown): string {
  return Array.isArray(role) ? role.join(',') : String(role);
}

/** better-auth stores a role's permission as JSON text. */
function permissionOf(permission: unknown): Record<string, unknown> {
  if (typeof permission === 'string') {
    try {
      const parsed: unknown = JSON.parse(permission);

      return isObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  return isObject(permission) ? permission : {};
}

/**
 * The database keeps an organization's `metadata` as JSON text; better-auth's answer has it
 * parsed. Parsed on both sides, so an unchanged value compares equal.
 */
function withMetadata(row: Row): Row {
  if (typeof row.metadata !== 'string') return row;

  try {
    return { ...row, metadata: JSON.parse(row.metadata) as unknown };
  } catch {
    return row;
  }
}

function pick(row: Row, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => key in row).map((key) => [key, row[key]]));
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}
