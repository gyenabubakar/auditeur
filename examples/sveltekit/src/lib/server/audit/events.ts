import { defineEvent } from 'auditeur';
import * as z from 'zod';

/** A member's role changed. The member is a person, so their name is encrypted too. */
export const MemberRoleChanged = defineEvent('member.role_changed', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: z.object({ role: z.enum(['viewer', 'editor', 'admin']) }),
});

/** Someone tried to change a role without the right to. */
export const MemberRoleChangeDenied = defineEvent('member.role_change_denied', {
  target: 'member',
  targetIsPerson: true,
  standalone: true,
});

export const EVENTS = [MemberRoleChanged, MemberRoleChangeDenied];
