/**
 * Roles a workspace defines for itself, and what they allow. The target is the role, by name.
 * `permission` maps a resource to the actions the role may take on it, such as
 * `{ project: ['read', 'update'] }`.
 */
import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const RoleCreated = defineEvent('role.created', {
  target: 'role',
  metadata: v.object({ permission: v.record(v.string(), v.unknown()) }),
  describe: {
    en: (e) => d`${e.actor} created the role ${e.target}`,
    de: (e) => d`${e.actor} hat die Rolle ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé le rôle ${e.target}`,
  },
});

export const RoleUpdated = defineEvent('role.updated', {
  target: 'role',
  changes: v.record(v.string(), v.unknown()),
  describe: {
    en: (e) => d`${e.actor} changed the role ${e.target}`,
    de: (e) => d`${e.actor} hat die Rolle ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié le rôle ${e.target}`,
  },
});

export const RoleDeleted = defineEvent('role.deleted', {
  target: 'role',
  describe: {
    en: (e) => d`${e.actor} deleted the role ${e.target}`,
    de: (e) => d`${e.actor} hat die Rolle ${e.target} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé le rôle ${e.target}`,
  },
});
