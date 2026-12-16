import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import {
  Command,
  END,
  interrupt,
  MemorySaver,
  MessagesAnnotation,
  START,
  StateGraph,
} from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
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
import { auditToolCall } from './agents/index.ts';

/*
 * LangGraph 1.8: a ToolNode runs the tools. LangChain has no adapter here: a tool's function is
 * wrapped with auditToolCall(). `interrupt()` throws a GraphInterrupt, which is a stop and not a
 * failure, and resuming with `Command({ resume })` runs the whole tool again.
 */

function graphOf(tools: ConstructorParameters<typeof ToolNode>[0]) {
  return new StateGraph(MessagesAnnotation)
    .addNode('tools', new ToolNode(tools))
    .addEdge(START, 'tools')
    .addEdge('tools', END)
    .compile({ checkpointer: new MemorySaver() });
}

function askToCall(id: string, name: string, args: Record<string, unknown>) {
  return {
    messages: [
      new HumanMessage('go'),
      new AIMessage({ content: '', tool_calls: [{ id, name, args }] }),
    ],
  };
}

describe('LangGraph tools wrapped with auditToolCall()', () => {
  it('reaches the tool with the context, and logs the call with the entries it writes', async () => {
    const audit = agentAudit();
    const update = tool(
      (input: { title: string }, config) =>
        auditToolCall(
          audit,
          { tool: 'update_document', toolCallId: config?.toolCall?.id, arguments: input },
          async () => (await updateDocument(audit, input.title)).id,
        ),
      {
        name: 'update_document',
        description: 'Update a document',
        schema: z.object({ title: z.string() }),
      },
    );

    await inContext(audit, () =>
      graphOf([update]).invoke(askToCall('l1', 'update_document', { title: 'Plan' }), {
        configurable: { thread_id: 't1' },
      }),
    );

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(call!)).toMatchObject({
      tool: 'update_document',
      toolCallId: 'l1',
      outcome: 'succeeded',
    });
    expect(nested!.callId).toBe(call!.callId);
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
  });

  it('logs interrupt() as awaiting_approval, and the resumed run as a second call', async () => {
    const audit = agentAudit();
    const graph = graphOf([
      tool(
        (input: { path: string }) =>
          auditToolCall(audit, { tool: 'delete_file', arguments: input }, async () => {
            const answer = interrupt({ question: `Delete ${input.path}?` }) as string;

            await updateDocument(audit, `${answer} ${input.path}`);

            return 'deleted';
          }),
        {
          name: 'delete_file',
          description: 'Delete',
          schema: z.object({ path: z.string() }),
        },
      ),
    ]);
    const config = { configurable: { thread_id: 't2' } };

    const paused = (await inContext(audit, () =>
      graph.invoke(askToCall('l2', 'delete_file', { path: 'a.txt' }), config),
    )) as { __interrupt__?: unknown[] };

    expect(paused.__interrupt__).toHaveLength(1);

    await inContext(audit, () => graph.invoke(new Command({ resume: 'yes' }), config));

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(calls.map((entry) => metadataOf(entry).outcome)).toEqual([
      'awaiting_approval',
      'succeeded',
    ]);
    expect(calls[0]!.callId).not.toBe(calls[1]!.callId);

    const [nested] = await entriesOf(audit, 'document.updated');

    expect(nested!.callId).toBe(calls[1]!.callId);
    expect(nested!.changes!.after).toEqual({ title: 'yes a.txt' });
  });
});
