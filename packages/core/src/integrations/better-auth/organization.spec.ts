import { organization } from 'better-auth/plugins';
import { defaultAc } from 'better-auth/plugins/organization/access';
import { describe, expect, it } from 'vitest';
import type { AuditEntry } from '~/types.ts';
import { setup, TENANT } from './_test/setup.ts';

function organizationSetup() {
  return setup({
    plugins: [
      organization({
        // better-auth's own role set: its types clash under exactOptionalPropertyTypes.
        ac: defaultAc as never,
        teams: { enabled: true },
        dynamicAccessControl: { enabled: true },
      }),
    ],
    // As the docs advise: the organization is the tenant of its events.
    tenantId: (request) => request.organizationId ?? TENANT,
  });
}

function summary(entries: AuditEntry[]) {
  return entries.map((entry) => ({
    action: entry.action,
    tenantId: entry.tenantId,
    actor: entry.actor.type === 'user' ? entry.actor.user.name : entry.actor.type,
    affectedUser: entry.affectedUser?.name ?? null,
    target: entry.target?.name ?? entry.target?.id ?? null,
  }));
}

describe('the auditeur() plugin: organizations', () => {
  it('records the organization, its members and its invitations, under its own tenant', async () => {
    const t = organizationSetup();
    const zoe = await t.signUp('Zoë', 'zoe@example.com');
    const ada = await t.signUp('Ada');
    const bob = await t.signUp('Bob');

    t.take();

    const org = await t.call<{ id: string }>('createOrganization', {
      body: { name: 'Acme', slug: 'acme' },
      headers: zoe.headers,
    });
    const organizationId = org.id;

    await t.call('updateOrganization', {
      body: { organizationId, data: { name: 'Acme Ltd', slug: 'acme-ltd' } },
      headers: zoe.headers,
    });

    const invitation = await t.call<{ id: string }>('createInvitation', {
      body: { organizationId, email: ada.user.email, role: 'member' },
      headers: zoe.headers,
    });

    await t.call('acceptInvitation', {
      body: { invitationId: invitation.id },
      headers: ada.headers,
    });

    const member = (
      await t.call<{ members: { id: string; userId: string }[] }>('getFullOrganization', {
        query: { organizationId },
        headers: zoe.headers,
      })
    ).members.find((entry) => entry.userId === ada.user.id)!;

    await t.call('updateMemberRole', {
      body: { organizationId, memberId: member.id, role: 'admin' },
      headers: zoe.headers,
    });

    const forBob = await t.call<{ id: string }>('createInvitation', {
      body: { organizationId, email: bob.user.email, role: 'member' },
      headers: zoe.headers,
    });

    await t.call('rejectInvitation', { body: { invitationId: forBob.id }, headers: bob.headers });

    const forCarol = await t.call<{ id: string }>('createInvitation', {
      body: { organizationId, email: 'carol@example.com', role: 'member' },
      headers: zoe.headers,
    });

    await t.call('cancelInvitation', { body: { invitationId: forCarol.id }, headers: zoe.headers });
    await t.call('leaveOrganization', { body: { organizationId }, headers: ada.headers });
    await t.call('deleteOrganization', { body: { organizationId }, headers: zoe.headers });

    const written = t.take();

    expect(summary(written)).toEqual([
      {
        action: 'workspace.created',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Acme',
      },
      {
        action: 'workspace.renamed',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Acme Ltd',
      },
      {
        action: 'workspace.settings_updated',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Acme Ltd',
      },
      {
        action: 'member.invited',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: 'Ada',
        target: invitation.id,
      },
      {
        action: 'member.joined',
        tenantId: organizationId,
        actor: 'Ada',
        affectedUser: 'Ada',
        target: 'Ada',
      },
      {
        action: 'member.role_updated',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: 'Ada',
        target: 'Ada',
      },
      {
        action: 'member.invited',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: 'Bob',
        target: forBob.id,
      },
      {
        action: 'member.invitation_rejected',
        tenantId: organizationId,
        actor: 'Bob',
        affectedUser: null,
        target: forBob.id,
      },
      {
        action: 'member.invited',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: forCarol.id,
      },
      {
        action: 'member.invitation_canceled',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: forCarol.id,
      },
      {
        action: 'member.removed',
        tenantId: organizationId,
        actor: 'Ada',
        affectedUser: 'Ada',
        target: 'Ada',
      },
      {
        action: 'workspace.deleted',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Acme Ltd',
      },
    ]);
    expect(written[1]!.changes).toMatchObject({
      before: { name: 'Acme' },
      after: { name: 'Acme Ltd' },
    });
    expect(written[2]!.changes).toMatchObject({
      before: { slug: 'acme' },
      after: { slug: 'acme-ltd' },
    });
    expect(written[4]!.metadata).toEqual({ role: 'member', invitationId: invitation.id });
    expect(written[5]!.changes).toMatchObject({
      before: { role: 'member' },
      after: { role: 'admin' },
    });

    expect(written[10]!.metadata).toEqual({ reason: 'left' });
  });

  it('finds the active organization when the request does not name one', async () => {
    const t = organizationSetup();
    const zoe = await t.signUp('Zoë', 'zoe@example.com');
    // Creating it makes it the active organization of Zoë's session.
    const org = await t.call<{ id: string }>('createOrganization', {
      body: { name: 'Acme', slug: 'acme' },
      headers: zoe.headers,
    });

    t.take();
    await t.call('updateOrganization', {
      body: { data: { name: 'Acme Ltd' } },
      headers: zoe.headers,
    });
    await t.call('createOrgRole', {
      body: { role: 'auditor', permission: { member: ['create'] } },
      headers: zoe.headers,
    });
    await t.call('updateOrgRole', {
      body: { roleName: 'auditor', data: { permission: { member: ['create', 'update'] } } },
      headers: zoe.headers,
    });
    await t.call('deleteOrgRole', { body: { roleName: 'auditor' }, headers: zoe.headers });

    expect(summary(t.take()).map((entry) => [entry.action, entry.tenantId])).toEqual([
      ['workspace.renamed', org.id],
      ['role.created', org.id],
      ['role.updated', org.id],
      ['role.deleted', org.id],
    ]);
  });

  it('compares metadata as values, so sending it again unchanged writes nothing', async () => {
    const t = organizationSetup();
    const zoe = await t.signUp('Zoë', 'zoe@example.com');
    const org = await t.call<{ id: string }>('createOrganization', {
      body: { name: 'Acme', slug: 'acme', metadata: { plan: 'free' } },
      headers: zoe.headers,
    });

    async function update(metadata: Record<string, unknown>) {
      await t.call('updateOrganization', {
        body: { organizationId: org.id, data: { metadata } },
        headers: zoe.headers,
      });
    }

    t.take();
    await update({ plan: 'free' });
    await update({ plan: 'pro' });

    expect(t.take()).toMatchObject([
      {
        action: 'workspace.settings_updated',
        changes: { before: { metadata: { plan: 'free' } }, after: { metadata: { plan: 'pro' } } },
      },
    ]);
  });

  it('records teams and the roles an organization defines', async () => {
    const t = organizationSetup();
    const zoe = await t.signUp('Zoë', 'zoe@example.com');
    const ada = await t.signUp('Ada');
    const org = await t.call<{ id: string }>('createOrganization', {
      body: { name: 'Acme', slug: 'acme' },
      headers: zoe.headers,
    });
    const organizationId = org.id;

    const invitation = await t.call<{ id: string }>('createInvitation', {
      body: { organizationId, email: ada.user.email, role: 'member' },
      headers: zoe.headers,
    });

    await t.call('acceptInvitation', {
      body: { invitationId: invitation.id },
      headers: ada.headers,
    });
    t.take();

    const team = await t.call<{ id: string }>('createTeam', {
      body: { organizationId, name: 'Support' },
      headers: zoe.headers,
    });

    await t.call('updateTeam', {
      body: { teamId: team.id, data: { name: 'Help' } },
      headers: zoe.headers,
    });
    await t.call('addTeamMember', {
      body: { teamId: team.id, userId: ada.user.id },
      headers: zoe.headers,
    });
    await t.call('removeTeamMember', {
      body: { teamId: team.id, userId: ada.user.id },
      headers: zoe.headers,
    });
    await t.call('removeTeam', { body: { teamId: team.id, organizationId }, headers: zoe.headers });

    await t.call('createOrgRole', {
      body: { organizationId, role: 'auditor', permission: { member: ['create'] } },
      headers: zoe.headers,
    });
    await t.call('updateOrgRole', {
      body: {
        organizationId,
        roleName: 'auditor',
        data: { permission: { member: ['create', 'update'] } },
      },
      headers: zoe.headers,
    });
    await t.call('deleteOrgRole', {
      body: { organizationId, roleName: 'auditor' },
      headers: zoe.headers,
    });

    const written = t.take();

    expect(summary(written)).toEqual([
      {
        action: 'team.created',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Support',
      },
      {
        action: 'team.updated',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Help',
      },
      {
        action: 'team.member_added',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: 'Ada',
        target: 'Help',
      },
      {
        action: 'team.member_removed',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: 'Ada',
        target: 'Help',
      },
      {
        action: 'team.deleted',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'Help',
      },
      {
        action: 'role.created',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'auditor',
      },
      {
        action: 'role.updated',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'auditor',
      },
      {
        action: 'role.deleted',
        tenantId: organizationId,
        actor: 'Zoë',
        affectedUser: null,
        target: 'auditor',
      },
    ]);
    expect(written[1]!.changes).toMatchObject({
      before: { name: 'Support' },
      after: { name: 'Help' },
    });
    expect(written[5]!.metadata).toEqual({ permission: { member: ['create'] } });
    expect(written[6]!.changes).toMatchObject({
      before: { permission: { member: ['create'] } },
      after: { permission: { member: ['create', 'update'] } },
    });
  });
});
