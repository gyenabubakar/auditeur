import type { StandardSchemaV1 } from '@standard-schema/spec';
import { defineInternalEvent, sensitive } from '~/events/index.ts';

/** Accepts any metadata: auditeur builds it itself. */
const ANY_METADATA: StandardSchemaV1 = {
  '~standard': { version: 1, vendor: 'auditeur', validate: (value) => ({ value }) },
};

/**
 * A stream is a way for entries to leave the system, so each change to one is logged. The
 * target is the stream; the metadata never holds its destination's credentials.
 */
export const AuditLogStreamCreated = defineInternalEvent('audit_log.stream_created', {
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

export const AuditLogStreamUpdated = defineInternalEvent('audit_log.stream_updated', {
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

export const AuditLogStreamDeleted = defineInternalEvent('audit_log.stream_deleted', {
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

/** Someone sent a stream a sample entry, to check its settings. The metadata says if it worked. */
export const AuditLogStreamTested = defineInternalEvent('audit_log.stream_tested', {
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

/** A stream failed too many times in a row: it keeps retrying, more slowly. */
export const AuditLogStreamFailing = defineInternalEvent('audit_log.stream_failing', {
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

/**
 * How many entries of one event and key a coalescing window held back. The key can hold an IP
 * or an id, so it is encrypted with the entry's own key.
 */
export const AuditLogCoalesced = defineInternalEvent('audit_log.coalesced', {
  standalone: true,
  metadata: ANY_METADATA,
  privacy: { 'metadata.key': sensitive() },
});

export const DELIVERY_EVENTS = [
  AuditLogStreamCreated,
  AuditLogStreamUpdated,
  AuditLogStreamDeleted,
  AuditLogStreamTested,
  AuditLogStreamFailing,
  AuditLogCoalesced,
];
