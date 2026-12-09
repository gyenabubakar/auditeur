/**
 * An app-wide user account, changed by an administrator: its role and whether it may sign in.
 * A role within one workspace is `member.role_updated` instead. The affected user is the account.
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/** The `admin-granted` default alert reads `changes.after.role`, as for `member.role_updated`. */
export const UserRoleUpdated = defineEvent('user.role_updated', {
  affectedUser: 'required',
  changes: v.object({ role: v.string() }),
  describe: {
    en: (e) => d`${e.actor} changed the role of ${e.affectedUser} to ${e.changes?.after?.role}`,
    de: (e) =>
      d`${e.actor} hat die Rolle von ${e.affectedUser} auf ${e.changes?.after?.role} geändert`,
    fr: (e) => d`${e.actor} a changé le rôle de ${e.affectedUser} en ${e.changes?.after?.role}`,
  },
});

/**
 * `expiresAt`: when the ban ends, as an ISO date; left out for a ban with no end. A free-text
 * reason can name people, so it is encrypted with the entry's own key.
 */
export const UserBanned = defineEvent('user.banned', {
  affectedUser: 'required',
  metadata: v.object({ reason: v.optional(v.string()), expiresAt: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  describe: {
    en: (e) => d`${e.actor} banned ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} gesperrt`,
    fr: (e) => d`${e.actor} a banni ${e.affectedUser}`,
  },
});

export const UserUnbanned = defineEvent('user.unbanned', {
  affectedUser: 'required',
  describe: {
    en: (e) => d`${e.actor} lifted the ban on ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Sperre von ${e.affectedUser} aufgehoben`,
    fr: (e) => d`${e.actor} a levé le bannissement de ${e.affectedUser}`,
  },
});
