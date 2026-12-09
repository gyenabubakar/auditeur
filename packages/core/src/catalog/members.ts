/**
 * Who belongs to a workspace, and with what role.
 *
 * The member is both the target and the affected user: its name and email are encrypted under
 * that person's key, so erasing them hides it. `role` is a plain string, since every app has its
 * own roles; the `admin-granted` default alert reads `changes.after.role` of
 * `member.role_updated`.
 */
import * as v from 'valibot';
import { defineEvent, pii, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/**
 * The target is the invitation. The person may have no account yet: pass `affectedUser` when
 * they do, so their email is encrypted under their key; otherwise it is under the entry's own
 * key, like a `sensitive()` value.
 */
export const MemberInvited = defineEvent('member.invited', {
  target: 'invitation',
  affectedUser: 'optional',
  metadata: v.object({ email: v.string(), role: v.string() }),
  privacy: { 'metadata.email': pii('affectedUser') },
  describe: {
    en: (e) => d`${e.actor} invited ${e.metadata.email} as ${e.metadata.role}`,
    de: (e) => d`${e.actor} hat ${e.metadata.email} als ${e.metadata.role} eingeladen`,
    fr: (e) => d`${e.actor} a invité ${e.metadata.email} en tant que ${e.metadata.role}`,
  },
});

export const MemberJoined = defineEvent('member.joined', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: v.object({ role: v.string(), invitationId: v.optional(v.string()) }),
  describe: {
    en: (e) => d`${e.affectedUser} joined the workspace as ${e.metadata.role}`,
    de: (e) => d`${e.affectedUser} ist dem Workspace als ${e.metadata.role} beigetreten`,
    fr: (e) => d`${e.affectedUser} a rejoint l'espace de travail en tant que ${e.metadata.role}`,
  },
});

export const MemberRoleUpdated = defineEvent('member.role_updated', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: v.object({ role: v.string() }),
  describe: {
    en: (e) => d`${e.actor} changed the role of ${e.affectedUser} to ${e.changes?.after?.role}`,
    de: (e) =>
      d`${e.actor} hat die Rolle von ${e.affectedUser} auf ${e.changes?.after?.role} geändert`,
    fr: (e) => d`${e.actor} a changé le rôle de ${e.affectedUser} en ${e.changes?.after?.role}`,
  },
});

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
export const MemberRemoved = defineEvent('member.removed', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: v.object({ reason: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  describe: {
    en: (e) => d`${e.actor} removed ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} entfernt`,
    fr: (e) => d`${e.actor} a retiré ${e.affectedUser}`,
  },
});

/** The actor is the person who was invited. The target is the invitation. */
export const MemberInvitationRejected = defineEvent('member.invitation_rejected', {
  target: 'invitation',
  describe: {
    en: (e) => d`${e.actor} declined an invitation`,
    de: (e) => d`${e.actor} hat eine Einladung abgelehnt`,
    fr: (e) => d`${e.actor} a refusé une invitation`,
  },
});

/** As for `member.invited`, pass `affectedUser` when the email belongs to an account. */
export const MemberInvitationCanceled = defineEvent('member.invitation_canceled', {
  target: 'invitation',
  affectedUser: 'optional',
  metadata: v.object({ email: v.string() }),
  privacy: { 'metadata.email': pii('affectedUser') },
  describe: {
    en: (e) => d`${e.actor} canceled the invitation of ${e.metadata.email}`,
    de: (e) => d`${e.actor} hat die Einladung von ${e.metadata.email} zurückgezogen`,
    fr: (e) => d`${e.actor} a annulé l'invitation de ${e.metadata.email}`,
  },
});

/**
 * A note support staff wrote about a member. Notes hold anything, so the note is `sensitive()`:
 * masked unless the reader may decrypt it, and it can be redacted entry by entry.
 */
export const MemberSupportNoteAdded = defineEvent('member.support_note_added', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: v.object({ note: v.string() }),
  privacy: { 'metadata.note': sensitive() },
  describe: {
    en: (e) => d`${e.actor} added a support note about ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat eine Support-Notiz zu ${e.affectedUser} hinzugefügt`,
    fr: (e) => d`${e.actor} a ajouté une note de support sur ${e.affectedUser}`,
  },
});
