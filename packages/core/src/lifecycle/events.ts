import type { StandardSchemaV1 } from '@standard-schema/spec';
import { defineInternalEvent, sensitive } from '~/events/index.ts';

/** Accepts any metadata: auditeur builds it itself. */
const ANY_METADATA: StandardSchemaV1 = {
  '~standard': { version: 1, vendor: 'auditeur', validate: (value) => ({ value }) },
};

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
const REASON = { 'metadata.reason': sensitive() };

export const AuditLogHoldPlaced = defineInternalEvent('audit_log.hold_placed', {
  standalone: true,
  metadata: ANY_METADATA,
  privacy: REASON,
});

export const AuditLogHoldReleased = defineInternalEvent('audit_log.hold_released', {
  standalone: true,
  metadata: ANY_METADATA,
});

/** Someone's personal data was erased. It keeps their id only: never what was erased. */
export const DataErased = defineInternalEvent('data.erased', {
  standalone: true,
  affectedUser: 'required',
  metadata: ANY_METADATA,
});

/** One entry's `sensitive()` values were made unreadable. */
export const DataRedacted = defineInternalEvent('data.redacted', {
  standalone: true,
  target: 'audit_entry',
  metadata: ANY_METADATA,
  privacy: REASON,
});

export const AuditLogPurged = defineInternalEvent('audit_log.purged', {
  standalone: true,
  metadata: ANY_METADATA,
});

export const AuditLogSubjectExported = defineInternalEvent('audit_log.subject_exported', {
  standalone: true,
  affectedUser: 'required',
  metadata: ANY_METADATA,
});

export const LIFECYCLE_EVENTS = [
  AuditLogHoldPlaced,
  AuditLogHoldReleased,
  DataErased,
  DataRedacted,
  AuditLogPurged,
  AuditLogSubjectExported,
];
