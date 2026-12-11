import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { createInstance } from '~/auditeur.ts';
import { defineEvent, sensitive } from '~/events/index.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { agentActor, toolCallInput } from './agents.ts';
import mcp from './fixtures/mcp-tools-call.json' with { type: 'json' };

/*
 * The fixture holds the examples of the MCP specification, revision 2026-07-28, server/tools
 * page (modelcontextprotocol.io/specification/2026-07-28/server/tools), read 2026-12-08.
 */

const TENANT = 'tenant_acme';
const ADA = { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' };
const ToolCalled = defineEvent('agent.tool_called', {
  standalone: true,
  metadata: z.object({
    tool: z.string(),
    arguments: z.record(z.string(), z.unknown()),
    maskedArguments: z.array(z.string()),
    outcome: z.enum(['called', 'succeeded', 'tool_error', 'input_required', 'protocol_error']),
    errorCode: z.number().optional(),
  }),
  privacy: { 'metadata.arguments': sensitive() },
});

describe('agentActor', () => {
  it('builds an agent actor, with or without a user', () => {
    expect(agentActor({ name: 'support-bot', onBehalfOf: ADA })).toEqual({
      type: 'agent',
      name: 'support-bot',
      onBehalfOf: ADA,
    });
    expect(agentActor({ name: 'nightly-cleanup' })).toEqual({
      type: 'agent',
      name: 'nightly-cleanup',
      onBehalfOf: null,
    });
  });
});

describe('toolCallInput', () => {
  const { params } = mcp.request;

  it('leaves every argument value out by default', () => {
    const input = toolCallInput({
      tool: params.name,
      args: params.arguments,
      result: mcp.response.result,
    });

    expect(input).toEqual({
      metadata: {
        tool: 'get_weather',
        arguments: {},
        maskedArguments: ['location'],
        outcome: 'succeeded',
      },
    });
    expect(JSON.stringify(input)).not.toContain('New York');
  });

  it('keeps the values of the arguments named in keep, never the result content', () => {
    const args = { ...params.arguments, apiKey: 'sk_live_123' };
    const input = toolCallInput({
      tool: params.name,
      args,
      keep: ['location'],
      result: mcp.structuredResponse.result,
    });

    expect(input.metadata).toMatchObject({
      arguments: { location: 'New York' },
      maskedArguments: ['apiKey'],
      outcome: 'succeeded',
    });
    expect(JSON.stringify(input)).not.toMatch(/sk_live_123|humidity/);
  });

  it('reads each outcome the spec defines', () => {
    function outcome(options: Partial<Parameters<typeof toolCallInput>[0]>) {
      return toolCallInput({ tool: params.name, args: params.arguments, ...options }).metadata;
    }

    expect(outcome({ result: mcp.toolError.result })).toMatchObject({ outcome: 'tool_error' });
    expect(outcome({ result: mcp.inputRequiredResponse.result })).toMatchObject({
      outcome: 'input_required',
    });
    expect(outcome({ error: mcp.protocolError.error })).toMatchObject({
      outcome: 'protocol_error',
      errorCode: -32602,
    });
    expect(outcome({})).toMatchObject({ outcome: 'called' });
  });

  it('reads the { toolResult } shape of servers older than revision 2024-11-05 as succeeded', () => {
    const input = toolCallInput({ tool: params.name, result: { toolResult: { isError: true } } });

    expect(input.metadata.outcome).toBe('succeeded');
  });

  it('is accepted by log() with an agent actor', async () => {
    createInstance(
      { database: memoryAdapter(), events: [ToolCalled], keys: { kek: TEST_KEK } },
      true,
    );

    const entry = await ToolCalled.log({
      tenantId: TENANT,
      actor: agentActor({ name: 'support-bot', onBehalfOf: ADA }),
      ...toolCallInput({
        tool: params.name,
        args: params.arguments,
        keep: ['location'],
        result: mcp.response.result,
      }),
    });

    expect(entry).toMatchObject({
      action: 'agent.tool_called',
      actor: { type: 'agent', name: 'support-bot', onBehalfOf: ADA },
      metadata: {
        tool: 'get_weather',
        arguments: { location: 'New York' },
        maskedArguments: [],
        outcome: 'succeeded',
      },
    });
  });
});
