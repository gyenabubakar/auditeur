import { error } from '@sveltejs/kit';
import { contextOf } from '#lib/server/members.ts';
import { getRequestEvent } from '$app/server';
import type { Member } from '#lib/server/members.ts';

/** The signed-in member, for a remote function or an endpoint. Throws 401 when no one is. */
export function signedInMember(): Member {
  const { member } = getRequestEvent().locals;

  if (member === null) error(401, 'Sign in first');

  return member;
}

/** Who reads or changes the log: every read and stream change is logged as theirs. */
export function signedInContext() {
  return contextOf(signedInMember());
}
