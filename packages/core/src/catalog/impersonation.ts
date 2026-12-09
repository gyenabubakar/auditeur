/**
 * Staff acting as a customer's user.
 *
 * Log both events with the impersonation actor, `{ type: 'impersonation', operator, subject }`,
 * like every action taken during the session: the `impersonation-used` default alert
 * (`actor_type:impersonation`) then fires as soon as it starts. The affected user is the
 * subject. Both are `standalone`, since a session often starts inside an auth library.
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';
import type { ActorView, UserView } from '~/query/view.ts';

/** The staff member, also when the app logs them as a plain `user` actor. */
function operatorOf(actor: ActorView): ActorView | UserView {
  return actor.type === 'impersonation' ? actor.operator : actor;
}

/**
 * `reason`: why staff needed it, when the tool asks for one. Free text can name people, so it
 * is `sensitive()`.
 */
export const ImpersonationStarted = defineEvent('impersonation.started', {
  standalone: true,
  affectedUser: 'required',
  metadata: v.object({ reason: v.optional(v.string()), ticket: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  describe: {
    en: (e) => d`${operatorOf(e.actor)} started acting as ${e.affectedUser}`,
    de: (e) => d`${operatorOf(e.actor)} hat begonnen, als ${e.affectedUser} zu handeln`,
    fr: (e) => d`${operatorOf(e.actor)} a commencé à agir en tant que ${e.affectedUser}`,
  },
});

export const ImpersonationEnded = defineEvent('impersonation.ended', {
  standalone: true,
  affectedUser: 'required',
  describe: {
    en: (e) => d`${operatorOf(e.actor)} stopped acting as ${e.affectedUser}`,
    de: (e) => d`${operatorOf(e.actor)} hat aufgehört, als ${e.affectedUser} zu handeln`,
    fr: (e) => d`${operatorOf(e.actor)} a cessé d'agir en tant que ${e.affectedUser}`,
  },
});
