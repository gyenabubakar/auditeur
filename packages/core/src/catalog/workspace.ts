/**
 * A workspace (or organization, or team) and its settings. The target is the workspace, named
 * as it is called now.
 *
 * `workspace.settings_updated` accepts any object, since every app has its own settings: it
 * stores every field it is given and marks none of them. Copy it and declare your settings,
 * with markers on any that hold personal data or secrets (a webhook URL with a token, say).
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const WorkspaceCreated = defineEvent('workspace.created', {
  target: 'workspace',
  describe: {
    en: (e) => d`${e.actor} created the workspace ${e.target}`,
    de: (e) => d`${e.actor} hat den Workspace ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé l'espace de travail ${e.target}`,
  },
});

export const WorkspaceRenamed = defineEvent('workspace.renamed', {
  target: 'workspace',
  changes: v.object({ name: v.string() }),
  describe: {
    en: (e) => d`${e.actor} renamed the workspace to ${e.changes?.after?.name}`,
    de: (e) => d`${e.actor} hat den Workspace in ${e.changes?.after?.name} umbenannt`,
    fr: (e) => d`${e.actor} a renommé l'espace de travail en ${e.changes?.after?.name}`,
  },
});

/** The affected user is the new owner; `ownerId` goes from the old owner's id to theirs. */
export const WorkspaceOwnerTransferred = defineEvent('workspace.owner_transferred', {
  target: 'workspace',
  affectedUser: 'required',
  changes: v.object({ ownerId: v.string() }),
  describe: {
    en: (e) => d`${e.actor} transferred the workspace ${e.target} to ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat den Workspace ${e.target} an ${e.affectedUser} übertragen`,
    fr: (e) => d`${e.actor} a transféré l'espace de travail ${e.target} à ${e.affectedUser}`,
  },
});

export const WorkspaceSettingsUpdated = defineEvent('workspace.settings_updated', {
  target: 'workspace',
  changes: v.record(v.string(), v.unknown()),
  describe: {
    en: (e) => d`${e.actor} changed the settings of the workspace ${e.target}`,
    de: (e) => d`${e.actor} hat die Einstellungen des Workspaces ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié les paramètres de l'espace de travail ${e.target}`,
  },
});

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
export const WorkspaceDeleted = defineEvent('workspace.deleted', {
  target: 'workspace',
  metadata: v.object({ reason: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  describe: {
    en: (e) => d`${e.actor} deleted the workspace ${e.target}`,
    de: (e) => d`${e.actor} hat den Workspace ${e.target} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé l'espace de travail ${e.target}`,
  },
});
