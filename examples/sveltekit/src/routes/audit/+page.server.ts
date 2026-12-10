import { redirect } from '@sveltejs/kit';
import { audit } from '#lib/server/audit/audit.ts';
import { TENANT } from '#lib/server/members.ts';
import type { RequestEvent } from './$types';

/** The chain's state, shown over the log. The entries load in the page, through remote functions. */
export async function load(event: RequestEvent) {
  if (event.locals.member === null) redirect(303, '/login');

  const [health, verified] = await Promise.all([
    audit.health(),
    audit.verify({ tenantId: TENANT }),
  ]);

  return {
    pending: health.pending,
    problems: health.problems,
    verified: {
      ok: verified.ok,
      checked: verified.checked,
      checkpoints: verified.checkpoints,
      problems: verified.problems.map((problem) => problem.kind),
    },
  };
}
