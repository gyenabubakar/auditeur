import { d, defineEvent } from 'auditeur';
import * as z from 'zod';

/** A member's role changed. The member is a person, so their name is encrypted too. */
export const MemberRoleChanged = defineEvent('member.role_changed', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: z.object({ role: z.enum(['viewer', 'editor', 'admin']) }),
  describe: {
    en: (e) =>
      d`${e.actor} changed ${e.affectedUser}'s role from ${e.changes?.before?.role} to ${e.changes?.after?.role}`,
  },
});

/** Someone tried to change a role without the right to. */
export const MemberRoleChangeDenied = defineEvent('member.role_change_denied', {
  target: 'member',
  targetIsPerson: true,
  standalone: true,
  describe: { en: (e) => d`${e.actor} was refused a role change for ${e.target}` },
});

export const EVENTS = [MemberRoleChanged, MemberRoleChangeDenied];
