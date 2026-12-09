/**
 * Teams inside a workspace, and who is in them. The target is the team, named as it is called
 * now. `team.updated` accepts any object, like `workspace.settings_updated`: copy it and declare
 * your fields if any hold personal data.
 */
import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const TeamCreated = defineEvent('team.created', {
  target: 'team',
  describe: {
    en: (e) => d`${e.actor} created the team ${e.target}`,
    de: (e) => d`${e.actor} hat das Team ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé l'équipe ${e.target}`,
  },
});

export const TeamUpdated = defineEvent('team.updated', {
  target: 'team',
  changes: v.record(v.string(), v.unknown()),
  describe: {
    en: (e) => d`${e.actor} changed the team ${e.target}`,
    de: (e) => d`${e.actor} hat das Team ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié l'équipe ${e.target}`,
  },
});

export const TeamDeleted = defineEvent('team.deleted', {
  target: 'team',
  describe: {
    en: (e) => d`${e.actor} deleted the team ${e.target}`,
    de: (e) => d`${e.actor} hat das Team ${e.target} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé l'équipe ${e.target}`,
  },
});

export const TeamMemberAdded = defineEvent('team.member_added', {
  target: 'team',
  affectedUser: 'required',
  describe: {
    en: (e) => d`${e.actor} added ${e.affectedUser} to the team ${e.target}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} zum Team ${e.target} hinzugefügt`,
    fr: (e) => d`${e.actor} a ajouté ${e.affectedUser} à l'équipe ${e.target}`,
  },
});

export const TeamMemberRemoved = defineEvent('team.member_removed', {
  target: 'team',
  affectedUser: 'required',
  describe: {
    en: (e) => d`${e.actor} removed ${e.affectedUser} from the team ${e.target}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} aus dem Team ${e.target} entfernt`,
    fr: (e) => d`${e.actor} a retiré ${e.affectedUser} de l'équipe ${e.target}`,
  },
});
