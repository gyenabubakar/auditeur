import { type } from 'arktype';
import * as v from 'valibot';
import * as z from 'zod';
import { defineEvent, pii, secret, sensitive } from '../events/index.ts';

export const MemberRoleUpdated = defineEvent('member.role_updated', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: z.object({ role: z.enum(['viewer', 'editor', 'admin']) }),
  metadata: z.object({ ticket: z.string().optional() }),
  tier: 'critical',
});

export const NotifierUpdated = defineEvent('notifier.updated', {
  target: 'notifier',
  changes: z.object({ url: z.string().url(), severityFilter: z.string() }),
  privacy: { 'changes.url': secret({ mask: 'fingerprint' }) },
});

export const SupportNoteAdded = defineEvent('member.support_note_added', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: z.object({ note: z.string(), contactEmail: z.string() }),
  privacy: {
    'metadata.note': sensitive(),
    'metadata.contactEmail': pii('affectedUser'),
  },
});

export const ApiKeyCreated = defineEvent('api_key.created', {
  target: 'api_key',
  changes: v.object({ name: v.string(), scopes: v.array(v.string()) }),
  metadata: v.object({ token: v.string(), hookPath: v.string() }),
  privacy: {
    'metadata.token': secret(),
    'metadata.hookPath': secret({ mask: (value) => `${String(value).slice(0, 6)}…` }),
  },
});

export const MonitorPaused = defineEvent('monitor.paused', {
  target: 'monitor',
  metadata: type({ reason: 'string', 'minutes?': 'number' }),
});

export const LoginFailed = defineEvent('auth.login_failed', {
  standalone: true,
  metadata: z.object({ username: z.string() }),
  privacy: { 'metadata.username': sensitive() },
});

export const InvoicePaid = defineEvent('billing.invoice_paid', {
  source: 'external',
  standalone: true,
  metadata: z.object({ invoiceId: z.string() }),
});

export const ALL_EVENTS = [
  MemberRoleUpdated,
  NotifierUpdated,
  SupportNoteAdded,
  ApiKeyCreated,
  MonitorPaused,
  LoginFailed,
  InvoicePaid,
];
