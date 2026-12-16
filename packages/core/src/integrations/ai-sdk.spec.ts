import { createMCPClient } from '@ai-sdk/mcp';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { generateText, isStepCount, streamText, tool } from 'ai';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import type { ModelMessage } from 'ai';
import { AgentToolCalled } from '~/catalog/agents.ts';
import { AuditConfigError } from '~/errors.ts';
import {
  ADA,
  AGENT,
  agentAudit,
  allowedOf,
  entriesOf,
  inContext,
  metadataOf,
  updateDocument,
} from './_test/agents.ts';
import { serve } from './_test/http.ts';
import { auditApprovals, auditTools } from './ai-sdk.ts';
import { auditMcpClient } from './mcp/index.ts';
import type { AgentAudit } from './_test/agents.ts';

/*
 * The AI SDK 7 (`ai`), driven by its own mock model (`ai/test`): the calls are real, only the
 * model is scripted.
 */

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

type Step = (
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
  | { type: 'text'; text: string }
)[];

/** A model that answers with each step in turn, and then with the text "done". */
function scripted(...steps: Step[]) {
  let next = 0;

  return new MockLanguageModelV4({
    doGenerate: async () => {
      const content = (steps[next++] ?? [{ type: 'text', text: 'done' }]).map((part) =>
        part.type === 'tool-call' ? { ...part, input: JSON.stringify(part.input) } : part,
      );

      return {
        content,
        finishReason: {
          unified: content.some((part) => part.type === 'tool-call') ? 'tool-calls' : 'stop',
          raw: undefined,
        },
        usage: USAGE,
        warnings: [],
      } as never;
    },
    doStream: async () => {
      const content = steps[next++] ?? [{ type: 'text', text: 'done' }];
      const calls = content.filter((part) => part.type === 'tool-call');
      const chunks: unknown[] = [
        { type: 'stream-start', warnings: [] },
        ...calls.map((part) => ({ ...part, input: JSON.stringify(part.input) })),
      ];

      if (calls.length === 0) {
        chunks.push(
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'done' },
          { type: 'text-end', id: 't' },
        );
      }

      chunks.push({
        type: 'finish',
        finishReason: { unified: calls.length > 0 ? 'tool-calls' : 'stop', raw: undefined },
        usage: USAGE,
      });

      return { stream: simulateReadableStream({ chunks }) } as never;
    },
  });
}

function toolsOf(audit: AgentAudit) {
  return {
    update_document: tool({
      description: 'Update a document',
      inputSchema: z.object({ title: z.string() }),
      execute: async ({ title }) => (await updateDocument(audit, title)).id,
    }),
    delete_file: tool({
      description: 'Delete a file',
      inputSchema: z.object({ path: z.string() }),
      execute: async ({ path }) => {
        await updateDocument(audit, `deleted ${path}`);

        return `deleted ${path}`;
      },
    }),
    list_files: tool({
      description: 'List files',
      inputSchema: z.object({ dir: z.string().optional() }),
      execute: async () => ['a.txt'],
    }),
    crash: tool({
      description: 'Fails',
      inputSchema: z.object({ reason: z.string().optional() }),
      execute: async (): Promise<string> => {
        throw new Error('disk full');
      },
    }),
  };
}

function call(toolCallId: string, toolName: string, input: unknown) {
  return { type: 'tool-call', toolCallId, toolName, input } as const;
}

describe('auditTools', () => {
  it('logs each parallel call with its own id, and the entries it writes carry it', async () => {
    const audit = agentAudit();
    const model = scripted([
      call('c1', 'update_document', { title: 'One' }),
      call('c2', 'update_document', { title: 'Two' }),
      call('c3', 'list_files', {}),
    ]);

    await inContext(audit, () =>
      generateText({
        model,
        tools: auditTools(audit, toolsOf(audit), { keep: ['title'], readOnly: ['list_files'] }),
        prompt: 'go',
        stopWhen: isStepCount(3),
      }),
    );

    const calls = await entriesOf(audit, 'agent.tool_called');
    const nested = await entriesOf(audit, 'document.updated');

    expect(calls).toHaveLength(2);
    expect(new Set(calls.map((entry) => entry.callId)).size).toBe(2);

    for (const entry of calls) {
      const title = (metadataOf(entry).arguments as { title: string }).title;
      const written = nested.find((item) => item.callId === entry.callId);

      expect(written!.changes!.after).toEqual({ title });
      expect(written!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
      expect(metadataOf(entry).toolCallId).toMatch(/^c[12]$/);
    }

    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(1);
  });

  it('works with streamText too', async () => {
    const audit = agentAudit();
    const model = scripted([call('s1', 'update_document', { title: 'Streamed' })]);
    const result = await inContext(audit, async () => {
      const stream = streamText({
        model,
        tools: auditTools(audit, toolsOf(audit)),
        prompt: 'go',
        stopWhen: isStepCount(3),
      });

      return stream.text;
    });

    expect(result).toBe('done');

    const [entry] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(entry!)).toMatchObject({ tool: 'update_document', toolCallId: 's1' });
    expect(nested!.callId).toBe(entry!.callId);
  });

  it('logs a tool that throws as tool_error, and the AI SDK still gets the error', async () => {
    const audit = agentAudit();
    const model = scripted([call('e1', 'crash', {})]);

    const result = await inContext(audit, () =>
      generateText({
        model,
        tools: auditTools(audit, toolsOf(audit)),
        prompt: 'go',
        stopWhen: isStepCount(2),
      }),
    );

    expect(result.content.some((part) => part.type === 'tool-error')).toBe(true);
    expect(metadataOf((await entriesOf(audit, 'agent.tool_called'))[0]!)).toMatchObject({
      tool: 'crash',
      outcome: 'tool_error',
      error: 'disk full',
    });
  });

  it('reads the readOnlyHint of a tool from @ai-sdk/mcp', async () => {
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'remote', version: '1.0.0' });

      server.registerTool(
        'lookup',
        { description: 'x', inputSchema: z.object({}), annotations: { readOnlyHint: true } },
        async () => ({ content: [{ type: 'text', text: 'found' }] }),
      );

      return server;
    });
    const http = await serve((request) => handler.fetch(request));
    const audit = agentAudit();
    const client = auditMcpClient(
      audit,
      await createMCPClient({ transport: { type: 'http', url: http.url.href } }),
    );
    const tools = auditTools(audit, await client.tools());

    await inContext(audit, () =>
      generateText({
        model: scripted([call('m1', 'lookup', {})]),
        tools,
        prompt: 'go',
        stopWhen: isStepCount(2),
      }),
    );
    await client.close();
    await http.close();

    expect(await entriesOf(audit, 'agent.tool_called')).toEqual([]);
    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(1);
  });

  it('refuses a tool that streams its result, and leaves a tool without execute alone', () => {
    const streaming = {
      execute: async function* () {
        yield 1;
      },
    };

    const audit = agentAudit();

    expect(() => auditTools(audit, { streaming })).toThrow(AuditConfigError);

    const schema = { description: 'client side' };

    expect(auditTools(audit, { schema }).schema).toBe(schema);
  });
});

describe('auditApprovals', () => {
  const by = ADA;
  const at = '2026-12-01T10:00:00.000Z';

  /** The first request ends with an approval request; the second one resumes it. */
  async function approvalRound(
    audit: AgentAudit,
    decision: { approved: boolean; reason?: string },
  ) {
    const tools = auditTools(audit, toolsOf(audit));
    const toolApproval = { delete_file: 'user-approval' } as const;
    const first = await inContext(audit, () =>
      generateText({
        model: scripted([call('d1', 'delete_file', { path: 'temp.txt' })]),
        tools,
        toolApproval,
        prompt: 'delete it',
        stopWhen: isStepCount(3),
      }),
    );

    await inContext(audit, () => auditApprovals(audit, first, { by, at }));

    const request = first.content.find((part) => part.type === 'tool-approval-request')!;
    const messages: ModelMessage[] = [
      { role: 'user', content: 'delete it' },
      ...first.response.messages,
      {
        role: 'tool',
        content: [
          {
            type: 'tool-approval-response',
            approvalId: request.approvalId,
            approved: decision.approved,
            ...(decision.reason === undefined ? {} : { reason: decision.reason }),
          },
        ],
      },
    ];

    // The resuming request: the context is set again, and the person's answer is logged.
    await inContext(audit, async () => {
      await auditApprovals(audit, messages, { by, at });
      await generateText({
        model: scripted([{ type: 'text', text: 'ok' }]),
        tools,
        toolApproval,
        messages,
        stopWhen: isStepCount(3),
      });
    });

    return messages;
  }

  it('logs a request that waits, then the approval with who and when, then the run', async () => {
    const audit = agentAudit();

    await approvalRound(audit, { approved: true, reason: 'looks fine' });

    const calls = await entriesOf(audit, 'agent.tool_called');
    const summary = calls.map((entry) => [
      entry.outcome,
      metadataOf(entry).outcome ?? '',
      (metadataOf(entry).approval as { decision?: string } | undefined)?.decision ?? '',
    ]);

    expect(summary).toEqual([
      ['allowed', 'awaiting_approval', ''],
      ['allowed', '', 'approved'],
      ['allowed', 'succeeded', ''],
    ]);
    expect(metadataOf(calls[1]!)).toMatchObject({
      tool: 'delete_file',
      toolCallId: 'd1',
      approval: { decision: 'approved', by: { id: ADA.id }, at, via: 'app', reason: 'looks fine' },
    });
    expect(metadataOf(calls[2]!)).toMatchObject({ tool: 'delete_file', toolCallId: 'd1' });
    expect((await entriesOf(audit, 'document.updated'))[0]!.callId).toBe(calls[2]!.callId);
  });

  it('logs a denial by the person as a denial, with their words only in the sensitive reason', async () => {
    const audit = agentAudit();

    await approvalRound(audit, { approved: false, reason: 'not that file' });

    const denied = await audit.expectDenied(AgentToolCalled, { reason: 'approval_denied' });

    expect(denied.denialReason).toBe('approval_denied');
    expect(metadataOf(denied)).toMatchObject({
      tool: 'delete_file',
      approval: { decision: 'denied', by: { id: ADA.id }, via: 'app', reason: 'not that file' },
    });
    expect(await entriesOf(audit, 'document.updated')).toEqual([]);
    expect(
      (await allowedOf(audit, 'agent.tool_called')).map((entry) => metadataOf(entry).outcome),
    ).toEqual(['awaiting_approval']);
  });

  it('writes a decision once, even when called with the whole conversation again', async () => {
    const audit = agentAudit();
    const messages = await approvalRound(audit, { approved: true });

    await inContext(audit, () => auditApprovals(audit, messages, { by, at }));
    await inContext(audit, () => auditApprovals(audit, messages, { by, at }));

    expect(await entriesOf(audit, 'agent.tool_called')).toHaveLength(3);
  });

  it('logs automatic decisions as the policy, with nobody as the approver', async () => {
    const audit = agentAudit();
    const tools = auditTools(audit, toolsOf(audit));
    const approved = await inContext(audit, () =>
      generateText({
        model: scripted([call('p1', 'delete_file', { path: 'a' })]),
        tools,
        toolApproval: { delete_file: 'approved' },
        prompt: 'go',
        stopWhen: isStepCount(2),
      }),
    );
    const denied = await inContext(audit, () =>
      generateText({
        model: scripted([call('p2', 'delete_file', { path: 'b' })]),
        tools,
        toolApproval: { delete_file: { type: 'denied', reason: 'deleting is off' } },
        prompt: 'go',
        stopWhen: isStepCount(2),
      }),
    );

    await inContext(audit, async () => {
      await auditApprovals(audit, approved, { by });
      await auditApprovals(audit, denied, { by });
    });

    const decisions = (await entriesOf(audit, 'agent.tool_called')).filter(
      (entry) => metadataOf(entry).approval !== undefined,
    );

    expect(decisions.map((entry) => [entry.outcome, metadataOf(entry).approval])).toEqual([
      ['allowed', expect.objectContaining({ decision: 'approved', by: null, via: 'policy' })],
      [
        'denied',
        expect.objectContaining({
          decision: 'denied',
          by: null,
          via: 'policy',
          reason: 'deleting is off',
        }),
      ],
    ]);
    expect(decisions[1]!.denialReason).toBe('approval_denied');
  });
});
