import { defineEvent, pii } from 'auditeur';
import * as z from 'zod';

export const RoleChanged = defineEvent('member.role_changed', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: z.object({ role: z.string() }),
  metadata: z.object({ contact: z.string().optional() }),
  privacy: { 'metadata.contact': pii('affectedUser') },
});

export const ExportDenied = defineEvent('report.export_denied', { standalone: true });

export const EVENTS = [RoleChanged, ExportDenied];

const ZOE = { id: 'usr_zoe', email: 'Zoe@Example.com', name: 'Zoë' };

export const CONTEXT = {
  tenantId: 'tenant_acme',
  actor: { type: 'user' as const, user: ZOE },
  origin: { ip: '203.0.113.7', userAgent: 'test' },
};

export function roleChange(tx: unknown, role = 'admin') {
  return {
    tx: tx as never,
    target: { id: 'usr_ada', name: 'Ada' },
    affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
    changes: { fields: ['role'], before: { role: 'viewer' }, after: { role } },
    metadata: { contact: 'ada@example.com' },
  };
}
