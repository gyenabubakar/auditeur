import type { RequestEvent } from './$types';

export function load(event: RequestEvent) {
  return { me: event.locals.member };
}
