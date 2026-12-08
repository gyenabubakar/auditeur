import { defineInternalEvent } from '~/events/index.ts';
import { ANY_METADATA } from '~/query/internal-events.ts';

/** Someone generated evidence for a control: what they asked, and how many entries answered. */
export const AuditLogEvidenceGenerated = defineInternalEvent('audit_log.evidence_generated', {
  standalone: true,
  metadata: ANY_METADATA,
});

export const COMPLIANCE_EVENTS = [AuditLogEvidenceGenerated];
