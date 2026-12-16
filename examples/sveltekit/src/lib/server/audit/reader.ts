import { error } from '@sveltejs/kit';
import { readPermissionOf } from '#lib/server/audit/audit.ts';
import { contextOf } from '#lib/server/members.ts';
import { getRequestEvent } from '$app/server';
import type { Member } from '#lib/server/members.ts';

/** The signed-in member, for a remote function or an endpoint. Throws 401 when no one is. */
export function signedInMember(): Member {
  const { member } = getRequestEvent().locals;

  if (member === null) error(401, 'Sign in first');

  return member;
}

/**
 * Who reads the log: every read is logged as theirs. `authorize` in `audit.ts` refuses a
 * member who may not read; this answers them with a 403 first, not a server error.
 */
export function readerContext() {
  const member = signedInMember();

  if (!readPermissionOf(member.role).allow) error(403, 'Only admins and editors read the log');

  return contextOf(member);
}
