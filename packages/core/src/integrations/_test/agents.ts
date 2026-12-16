import * as z from 'zod';
import {
  AgentConnected,
  AgentDisconnected,
  AgentScopesUpdated,
  AgentToolCalled,
  AgentToolRead,
  AgentToolsUpdated,
} from '~/catalog/agents.ts';
import { defineEvent } from '~/events/index.ts';
import { createTestAudit } from '~/testing/index.ts';
import type { AgentContext } from '~/events/index.ts';
import type { TestAudit } from '~/testing/index.ts';
import type { AuditEntry } from '~/types.ts';

export const TENANT = 'tenant_acme';
export const ADA = { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' };
export const BOB = { id: 'usr_bob', email: 'bob@example.com', name: 'Bob' };

export const AGENT: AgentContext = {
  id: 'conn_claude_1',
  name: 'Claude',
  verified: true,
  onBehalfOf: ADA,
  session: 'conversation_9',
};

/** What an app's own function logs while a tool runs: the person is the actor. */
const DocumentUpdated = defineEvent('document.updated', {
  standalone: true,
  target: 'document',
  changes: z.object({ title: z.string() }),
});

const AGENT_EVENTS = {
  AgentToolCalled,
  AgentToolRead,
  AgentConnected,
  AgentDisconnected,
  AgentScopesUpdated,
  AgentToolsUpdated,
  DocumentUpdated,
};

export type AgentAudit = TestAudit<typeof AGENT_EVENTS>;

export function agentAudit(): AgentAudit {
  return createTestAudit({ events: AGENT_EVENTS, tenant: { default: TENANT } });
}

export function inContext<R>(audit: TestAudit, fn: () => R, agent: AgentContext = AGENT): R {
  return audit.run(
    { tenantId: TENANT, actor: { type: 'user', user: agent.onBehalfOf ?? ADA }, agent },
    fn,
  );
}

/** The app's nested write, as a Sociales procedure does it: the person is the actor. */
export function updateDocument(audit: AgentAudit, title = 'Plan'): Promise<AuditEntry> {
  return audit.log.DocumentUpdated({
    target: { id: 'doc_1', name: 'Roadmap' },
    changes: { before: null, after: { title } },
  });
}

export async function entriesOf(audit: TestAudit, action: string): Promise<AuditEntry[]> {
  return (await audit.entries()).filter((entry) => entry.action === action);
}

export async function allowedOf(audit: TestAudit, action: string): Promise<AuditEntry[]> {
  return (await entriesOf(audit, action)).filter((entry) => entry.outcome === 'allowed');
}

export function metadataOf(entry: AuditEntry): Record<string, unknown> {
  return entry.metadata as Record<string, unknown>;
}
