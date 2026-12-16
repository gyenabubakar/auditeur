import type { DeliveryBatch } from '~/delivery/types.ts';
import type { AuditEntryView } from '~/query/view.ts';

export function viewEntry(
  sequence: number,
  outcome: 'allowed' | 'denied' = 'allowed',
): AuditEntryView {
  return {
    id: `ae_${sequence}`,
    tenantId: 'tenant_acme',
    action: 'invoice.updated',
    eventVersion: 1,
    source: 'internal',
    actor: { type: 'user', user: { id: 'user_1', email: 'ada@example.com', name: 'Ada' } },
    target: { type: 'invoice', id: 'inv_1', name: null },
    affectedUser: null,
    outcome,
    denialReason: outcome === 'denied' ? 'missing role' : null,
    changes: { fields: ['total'], before: { total: 1 }, after: { total: 2 } },
    metadata: {},
    origin: { ip: '203.0.113.7', userAgent: 'curl', country: 'GB' },
    requestId: null,
    callId: null,
    causedBy: null,
    batchId: null,
    idempotencyKey: null,
    tier: null,
    occurredAt: '2026-03-01T10:20:30.123Z',
    recordedAt: '2026-03-01T10:20:31.000Z',
    seal: {
      sequence,
      prevHash: null,
      hash: 'b'.repeat(64),
      sealedAt: '2026-03-01T10:20:32.000Z',
    },
    description: [{ kind: 'text', text: 'Ada updated an invoice' }],
    label: 'Invoice updated',
  };
}

export function batchOf(count = 2): DeliveryBatch {
  return {
    tenantId: 'tenant_acme',
    streamId: 'siem',
    entries: Array.from({ length: count }, (_, index) => viewEntry(index + 1)),
    fromSequence: 1,
    toSequence: count,
    checkpoint: null,
  };
}
