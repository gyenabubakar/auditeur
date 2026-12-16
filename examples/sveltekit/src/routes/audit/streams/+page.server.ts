import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from './$types';

export function load(event: RequestEvent) {
  const { member } = event.locals;

  if (member === null) redirect(303, '/login');

  // The remote functions check this too: the page only saves a refused request.
  return { admin: member.role === 'admin' };
}
