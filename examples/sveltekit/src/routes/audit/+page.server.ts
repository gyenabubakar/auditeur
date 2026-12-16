import { redirect } from '@sveltejs/kit';
import { audit, readPermissionOf } from '#lib/server/audit/audit.ts';
import { TENANT } from '#lib/server/members.ts';
import type { RequestEvent } from './$types';

/** The chain's state, shown over the log. The entries load in the page, through remote functions. */
export async function load(event: RequestEvent) {
  const { member } = event.locals;

  if (member === null) redirect(303, '/login');
  if (!readPermissionOf(member.role).allow) return { canRead: false as const };

  const [health, verified] = await Promise.all([
    audit.health(),
    audit.verify({ tenantId: TENANT }),
  ]);

  return {
    canRead: true as const,
    pending: health.pending,
    verified: {
      ok: verified.ok,
      checked: verified.checked,
      checkpoints: verified.checkpoints,
      notes: verified.notes,
      problems: verified.problems.map((problem) => problem.kind),
    },
  };
}
