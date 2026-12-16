import { svelteKitHandler } from 'better-auth/svelte-kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { auth } from '#lib/server/auth.ts';
import { findMemberByEmail } from '#lib/server/members.ts';
import { building } from '$app/env';

/** Reads the session, and the member it signs in as, for every request. */
export async function handle(input: Parameters<Handle>[0]): Promise<Response> {
  const { event, resolve } = input;
  const session = await auth.api.getSession({ headers: event.request.headers });

  event.locals.member = session === null ? null : await findMemberByEmail(session.user.email);

  return svelteKitHandler({ event, resolve, auth, building });
}
