/**
 * The human response to an incident: who took it on, and who closed it. The outage itself is
 * monitoring data, not an audit event. The target is the incident.
 *
 * Both are `standalone`: they are often logged from an incident tool's webhook, with no
 * transaction of yours. A free-text note can name people, so it is `sensitive()`.
 */
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';
import { object, optional, string } from './schema.ts';

export const IncidentAcknowledged = defineEvent('incident.acknowledged', {
  standalone: true,
  target: 'incident',
  metadata: object({ severity: optional(string()), note: optional(string()) }),
  privacy: { 'metadata.note': sensitive() },
  describe: {
    en: (e) => d`${e.actor} acknowledged the incident ${e.target}`,
    de: (e) => d`${e.actor} hat den Vorfall ${e.target} bestätigt`,
    fr: (e) => d`${e.actor} a pris en charge l'incident ${e.target}`,
  },
});

export const IncidentResolved = defineEvent('incident.resolved', {
  standalone: true,
  target: 'incident',
  metadata: object({ severity: optional(string()), note: optional(string()) }),
  privacy: { 'metadata.note': sensitive() },
  describe: {
    en: (e) => d`${e.actor} resolved the incident ${e.target}`,
    de: (e) => d`${e.actor} hat den Vorfall ${e.target} behoben`,
    fr: (e) => d`${e.actor} a résolu l'incident ${e.target}`,
  },
});
