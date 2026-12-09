/**
 * Data that left or entered the app in bulk.
 *
 * `data.exported` and `data.imported` are the app's own; `data.erased` and `data.redacted` are
 * written by auditeur itself (`audit.erase()`, `audit.redact()`) and are here so that one
 * import lists the whole group. They are always registered, so passing them in `events` is
 * not needed. An export of the audit log itself is `audit_log.exported`, also written by
 * auditeur.
 *
 * Both are `standalone`: an export is a read, and a large import often runs in batches with
 * no single transaction.
 */
import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export { DataErased, DataRedacted } from '~/lifecycle/events.ts';

/**
 * `resource` names what was exported, such as `invoices`; `format` is such as `csv`. Pass
 * `affectedUser` when the export is one person's data, such as an access request.
 */
export const DataExported = defineEvent('data.exported', {
  standalone: true,
  affectedUser: 'optional',
  metadata: v.object({
    resource: v.string(),
    format: v.string(),
    count: v.optional(v.pipe(v.number(), v.finite())),
  }),
  describe: {
    en: (e) => d`${e.actor} exported ${e.metadata.resource} as ${e.metadata.format}`,
    de: (e) => d`${e.actor} hat ${e.metadata.resource} als ${e.metadata.format} exportiert`,
    fr: (e) => d`${e.actor} a exporté ${e.metadata.resource} au format ${e.metadata.format}`,
  },
});

export const DataImported = defineEvent('data.imported', {
  standalone: true,
  metadata: v.object({
    resource: v.string(),
    format: v.optional(v.string()),
    count: v.optional(v.pipe(v.number(), v.finite())),
  }),
  describe: {
    en: (e) => d`${e.actor} imported ${e.metadata.resource}`,
    de: (e) => d`${e.actor} hat ${e.metadata.resource} importiert`,
    fr: (e) => d`${e.actor} a importé ${e.metadata.resource}`,
  },
});
