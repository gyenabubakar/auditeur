import { Mastra } from '@mastra/core';
import { Agent } from '@mastra/core/agent';
import { InMemoryStore } from '@mastra/core/storage';
import { createTool } from '@mastra/core/tools';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { AgentToolCalled } from '~/catalog/agents.ts';
import {
  ADA,
  AGENT,
  agentAudit,
  entriesOf,
  inContext,
  metadataOf,
  updateDocument,
} from './_test/agents.ts';
import { auditToolCall } from './agents/index.ts';
import type { AgentAudit } from './_test/agents.ts';
import type { Approval } from './agents/index.ts';

/*
 * Mastra 1.89 with a scripted model. Mastra has no adapter here: its tools are wrapped with
 * auditToolCall(), and `ctx.agent.toolCallId` is Mastra's own id for the call.
 */

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** Mastra types its own model interface: the mock fits it at run time, not in the types. */
function scripted(...steps: { id: string; tool: string; input: unknown }[]): never {
  let next = 0;

  return new MockLanguageModelV3({
    doGenerate: async () => {
      const step = steps[next++];
      let content: unknown[] = [{ type: 'text', text: 'done' }];

      if (step !== undefined) {
        content = [
          {
            type: 'tool-call',
            toolCallId: step.id,
            toolName: step.tool,
            input: JSON.stringify(step.input),
          },
        ];
      }

      return {
        content,
        finishReason: { unified: step ? 'tool-calls' : 'stop', raw: undefined },
        usage: USAGE,
        warnings: [],
      } as never;
    },
  }) as never;
}

function deleteTool(
  audit: AgentAudit,
  approval?: () => Approval | undefined,
  requireApproval = false,
) {
  return createTool({
    id: 'delete_file',
    description: 'Delete a file',
    inputSchema: z.object({ path: z.string() }),
    requireApproval,
    execute: async ({ path }, ctx) =>
      auditToolCall(
        audit,
        {
          tool: 'delete_file',
          ...(ctx.agent?.toolCallId === undefined ? {} : { toolCallId: ctx.agent.toolCallId }),
          arguments: { path },
          ...(approval?.() === undefined ? {} : { approval: approval()! }),
        },
        async () => {
          await updateDocument(audit, `deleted ${path}`);

          return { deleted: path };
        },
      ),
  });
}

describe('Mastra tools wrapped with auditToolCall()', () => {
  it('reaches the tool with the context, and logs the call with the entries it writes', async () => {
    const audit = agentAudit();
    const agent = new Agent({
      id: 'helper',
      name: 'helper',
      instructions: 'help',
      model: scripted({ id: 'm1', tool: 'delete_file', input: { path: 'a.txt' } }),
      tools: { delete_file: deleteTool(audit) },
    });

    await inContext(audit, () => agent.generate('delete a.txt', { maxSteps: 3 }));

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(call!)).toMatchObject({
      tool: 'delete_file',
      toolCallId: 'm1',
      outcome: 'succeeded',
      maskedArguments: ['path'],
    });
    expect(nested!.callId).toBe(call!.callId);
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
  });

  it("runs an approved tool in the approver's request, which sets the context again", async () => {
    const audit = agentAudit();
    const approval: Approval = {
      decision: 'approved',
      by: ADA,
      at: '2026-12-01T10:00:00.000Z',
      via: 'app',
    };

    let approved = false;
    const agent = new Agent({
      id: 'helper',
      name: 'helper',
      instructions: 'help',
      model: scripted({ id: 'm2', tool: 'delete_file', input: { path: 'b.txt' } }),
      tools: { delete_file: deleteTool(audit, () => (approved ? approval : undefined), true) },
    });

    // A suspended run is kept in storage, which an agent gets from its Mastra instance.
    new Mastra({ agents: { helper: agent }, storage: new InMemoryStore() });

    const first = await inContext(audit, () =>
      agent.generate('delete b.txt', { maxSteps: 3, requireToolApproval: true }),
    );

    expect(first.finishReason).toBe('suspended');
    expect(await entriesOf(audit, 'agent.tool_called')).toEqual([]);

    approved = true;
    await inContext(audit, () =>
      agent.approveToolCallGenerate({
        runId: first.runId!,
        toolCallId: first.suspendPayload.toolCallId,
      }),
    );

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(call!)).toMatchObject({
      tool: 'delete_file',
      toolCallId: 'm2',
      approval: { decision: 'approved', by: { id: ADA.id }, via: 'app' },
    });
    expect(nested!.callId).toBe(call!.callId);
    expect(AgentToolCalled.action).toBe('agent.tool_called');
  });
});
