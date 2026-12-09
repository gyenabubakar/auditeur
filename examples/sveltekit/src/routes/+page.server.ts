import { fail, redirect } from '@sveltejs/kit';
import { audit } from '#lib/server/audit/audit.ts';
import { recentEntries } from '#lib/server/audit/recent.ts';
import { auth } from '#lib/server/auth.ts';
import { changeRole, listMembers, TENANT } from '#lib/server/members.ts';
import type { Member, Role } from '#lib/server/members.ts';
import type { Actions, RequestEvent } from './$types';

const ROLES: Role[] = ['viewer', 'editor', 'admin'];

function signedIn(event: RequestEvent): Member {
  if (event.locals.member === null) redirect(303, '/login');

  return event.locals.member;
}

export async function load(event: RequestEvent) {
  const me = signedIn(event);
  const [members, entries, health, verified] = await Promise.all([
    listMembers(),
    recentEntries(TENANT, me),
    audit.health(),
    audit.verify({ tenantId: TENANT }),
  ]);

  return { me, members, entries, health, verified };
}

export const actions = {
  changeRole: async (event) => {
    const actor = signedIn(event);
    const form = await event.request.formData();
    const role = String(form.get('role')) as Role;

    if (!ROLES.includes(role)) return fail(400, { message: 'Pick a role' });

    const result = await changeRole({ actor, memberId: String(form.get('memberId')), role });

    if (result === 'denied') {
      return fail(403, { message: 'Only admins can change roles: denial recorded' });
    }

    if (result === 'not_found') return fail(404, { message: 'No such member' });

    return { message: result === 'changed' ? 'Role changed and recorded' : 'Nothing to change' };
  },
  signOut: async (event) => {
    await auth.api.signOut({ headers: event.request.headers });

    redirect(303, '/login');
  },
} satisfies Actions;
