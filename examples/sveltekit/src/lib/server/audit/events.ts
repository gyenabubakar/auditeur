import { d, defineEvent, definePack } from 'auditeur';
import { AuthLoginFailed, AuthLoginSucceeded, AuthLogout } from 'auditeur/events/auth';
import { MemberRoleUpdated } from 'auditeur/events/members';

/** From the catalog: a member's role changed. The member is a person, so their name is encrypted. */
export { MemberRoleUpdated };

/** Someone tried to change a role without the right to. */
export const MemberRoleChangeDenied = defineEvent('member.role_change_denied', {
  target: 'member',
  targetIsPerson: true,
  standalone: true,
  describe: { en: (e) => d`${e.actor} was refused a role change for ${e.target}` },
});

/** Sign-ins, failed sign-ins and sign-outs come from the catalog too, logged in `auth.ts`. */
export const EVENTS = [
  MemberRoleUpdated,
  MemberRoleChangeDenied,
  AuthLoginSucceeded,
  AuthLoginFailed,
  AuthLogout,
];

/** Tables whose every change must come with an audit entry in the same transaction. */
export const AUDITED_TABLES = ['members'];

/**
 * This app's own pack: the one control its single feature gives evidence for. A real app would
 * also pass `soc2` and the other built-in packs once it logs every event they name.
 */
export const accessPack = definePack({
  id: 'example',
  name: 'Example access policy',
  version: '1.0.0',
  source: { title: 'The example app’s own policy', note: 'Written for this example.' },
  controls: [
    {
      id: 'ACCESS-1',
      title: 'Role changes are recorded',
      asks: 'Every change to a member’s role, and every refused attempt, is in the log.',
      events: ['member.role_updated', 'member.role_change_denied'],
      evidence: [
        { question: 'Every role change', filter: 'action:member.role_updated' },
        { question: 'Every refused role change', filter: 'action:member.role_change_denied' },
      ],
      limits: ['A change made outside the app, such as in a database console, is not in the log.'],
    },
  ],
});
