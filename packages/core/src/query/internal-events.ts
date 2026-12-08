import type { StandardSchemaV1 } from '@standard-schema/spec';
import { defineInternalEvent } from '~/events/index.ts';

/** Accepts any metadata: auditeur builds it itself. */
export const ANY_METADATA: StandardSchemaV1 = {
  '~standard': { version: 1, vendor: 'auditeur', validate: (value) => ({ value }) },
};

/** Someone read the log. One entry per reader and filter per 10 minutes, however many pages. */
export const AuditLogViewed = defineInternalEvent('audit_log.viewed', {
  standalone: true,
  metadata: ANY_METADATA,
});

/** Someone exported entries from the log. */
export const AuditLogExported = defineInternalEvent('audit_log.exported', {
  standalone: true,
  metadata: ANY_METADATA,
});

export const INTERNAL_EVENTS = [AuditLogViewed, AuditLogExported];
