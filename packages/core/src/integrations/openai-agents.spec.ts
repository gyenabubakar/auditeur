import { Agent, run, tool } from '@openai/agents';
import { assistantMessage, functionCall, ScriptedModel } from '@openai/agents/testing';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import {
  ADA,
  AGENT,
  agentAudit,
  entriesOf,
  inContext,
  metadataOf,
  updateDocument,
} from './_test/agents.ts';
import { auditToolOptions } from './openai-agents.ts';

/* @openai/agents 0.23, run with its own ScriptedModel: the calls are real, the model is not. */

describe('auditToolOptions', () => {
  it('logs each call of run(), with the entries it writes carrying the call id', async () => {
    const audit = agentAudit();
    const update = tool(
      auditToolOptions(
        audit,
        {
          name: 'update_document',
          description: 'Update a document',
          parameters: z.object({ title: z.string(), token: z.string() }),
          execute: async ({ title }: { title: string }) => (await updateDocument(audit, title)).id,
        },
        { keep: ['title'] },
      ),
    );
    const crash = tool(
      auditToolOptions(audit, {
        name: 'crash',
        description: 'Fails',
        parameters: z.object({}),
        execute: async () => {
          throw new Error('disk full');
        },
      }),
    );
    const model = new ScriptedModel([
      [
        functionCall('update_document', { title: 'Plan', token: 'sk-1' }, { callId: 'c1' }),
        functionCall('crash', {}, { callId: 'c2' }),
      ],
      [assistantMessage('done')],
    ]);
    const agent = new Agent({
      name: 'helper',
      instructions: 'help',
      model,
      tools: [update, crash],
    });

    const result = await inContext(audit, () => run(agent, 'go'));

    expect(result.finalOutput).toBe('done');

    const calls = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');
    const byTool = new Map(calls.map((entry) => [metadataOf(entry).tool, entry]));

    expect(metadataOf(byTool.get('update_document')!)).toMatchObject({
      toolCallId: 'c1',
      arguments: { title: 'Plan' },
      maskedArguments: ['token'],
      outcome: 'succeeded',
    });
    expect(JSON.stringify(calls)).not.toContain('sk-1');
    expect(metadataOf(byTool.get('crash')!)).toMatchObject({
      outcome: 'tool_error',
      error: 'disk full',
    });
    expect(nested!.callId).toBe(byTool.get('update_document')!.callId);
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
  });

  it('logs an approved call in the request that approves it, with who approved', async () => {
    const audit = agentAudit();
    const approvals = new Map([
      [
        'c3',
        {
          decision: 'approved' as const,
          by: ADA,
          at: '2026-12-01T10:00:00.000Z',
          via: 'app' as const,
        },
      ],
    ]);
    const del = tool(
      auditToolOptions(
        audit,
        {
          name: 'delete_file',
          description: 'Delete',
          parameters: z.object({ path: z.string() }),
          needsApproval: true,
          execute: async ({ path }: { path: string }) => {
            await updateDocument(audit, `deleted ${path}`);

            return `deleted ${path}`;
          },
        },
        { approval: ({ toolCallId }) => approvals.get(toolCallId ?? '') },
      ),
    );
    const model = new ScriptedModel([
      [functionCall('delete_file', { path: 'a.txt' }, { callId: 'c3' })],
      [assistantMessage('ok')],
    ]);
    const agent = new Agent({ name: 'helper', instructions: 'help', model, tools: [del] });

    const first = await inContext(audit, () => run(agent, 'go'));

    expect(first.interruptions).toHaveLength(1);
    expect(await entriesOf(audit, 'agent.tool_called')).toEqual([]);

    first.state.approve(first.interruptions[0]!);
    await inContext(audit, () => run(agent, first.state));

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(call!)).toMatchObject({
      tool: 'delete_file',
      toolCallId: 'c3',
      outcome: 'succeeded',
      approval: { decision: 'approved', by: { id: ADA.id }, via: 'app' },
    });
    expect(nested!.callId).toBe(call!.callId);
  });

  it('leaves options without execute as they are', () => {
    const options = { name: 'hosted' };

    expect(auditToolOptions(agentAudit(), options)).toBe(options);
  });
});
