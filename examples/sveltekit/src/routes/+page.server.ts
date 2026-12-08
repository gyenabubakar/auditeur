import { fail } from '@sveltejs/kit';
import { audit } from '#lib/server/audit/audit.ts';
import { recentEntries } from '#lib/server/audit/recent.ts';
import { changeRole, findMember, listMembers, TENANT } from '#lib/server/members.ts';
import type { Role } from '#lib/server/members.ts';
import type { Actions, RequestEvent } from './$types';

const ROLES: Role[] = ['viewer', 'editor', 'admin'];

export async function load() {
  const [members, entries, health, verified] = await Promise.all([
    listMembers(),
    recentEntries(TENANT),
    audit.health(),
    audit.verify({ tenantId: TENANT }),
  ]);

  return { members, entries, health, verified };
}

export const actions = {
  async default(event: RequestEvent) {
    const form = await event.request.formData();
    const actor = await findMember(String(form.get('actingAs')));
    const role = String(form.get('role')) as Role;

    if (actor === null || !ROLES.includes(role)) {
      return fail(400, { message: 'Pick a member and a role' });
    }

    const result = await changeRole({ actor, memberId: String(form.get('memberId')), role });

    if (result === 'denied') {
      return fail(403, { message: 'Only admins can change roles: denial recorded' });
    }

    if (result === 'not_found') return fail(404, { message: 'No such member' });

    return { message: result === 'changed' ? 'Role changed and recorded' : 'Nothing to change' };
  },
} satisfies Actions;
