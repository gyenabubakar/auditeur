import { createMCPClient } from '@ai-sdk/mcp';
import {
  Client as ClientV2,
  StreamableHTTPClientTransport as TransportV2,
} from '@modelcontextprotocol/client';
import { Client as ClientV1 } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as TransportV1 } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { AuditConfigError } from '~/errors.ts';
import { agentAudit, entriesOf, inContext, metadataOf } from '~/integrations/_test/agents.ts';
import { serve } from '~/integrations/_test/http.ts';
import { auditToolCall } from '~/integrations/agents/index.ts';
import { trackToolCall } from '~/integrations/agents/tool-call.ts';
import mcp from '~/integrations/fixtures/mcp-tools-call.json' with { type: 'json' };
import { auditMcpClient } from './index.ts';

/*
 * The fixture holds the examples of the MCP specification, revision 2026-07-28, server/tools
 * page (modelcontextprotocol.io/specification/2026-07-28/server/tools), read 2026-12-08.
 */

async function startServer() {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'remote', version: '1.0.0' });

    server.registerTool(
      'get_weather',
      { description: 'Weather', inputSchema: z.object({ location: z.string() }) },
      async ({ location }) => ({ content: [{ type: 'text', text: `Sunny in ${location}` }] }),
    );
    server.registerTool(
      'list_things',
      { description: 'Lists', inputSchema: z.object({}), annotations: { readOnlyHint: true } },
      async () => ({ content: [{ type: 'text', text: 'things' }] }),
    );
    server.registerTool('slow', { description: 'x', inputSchema: z.object({}) }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));

      return { content: [{ type: 'text', text: 'late' }] };
    });
    server.registerTool('broken', { description: 'x', inputSchema: z.object({}) }, async () => {
      throw new Error('remote failure');
    });

    return server;
  });

  return serve((request) => handler.fetch(request));
}

function outcomeOf(entry: Awaited<ReturnType<typeof entriesOf>>[number]) {
  const { tool, outcome, errorCode } = metadataOf(entry);

  return { tool, outcome, errorCode };
}

describe('auditMcpClient on the MCP SDK v2 client', () => {
  it('logs a call, its error result, a protocol error, a timeout and an abort', async () => {
    const http = await startServer();
    const audit = agentAudit();
    const client = auditMcpClient(audit, new ClientV2({ name: 'agent', version: '1.0.0' }), {
      keep: { get_weather: ['location'] },
    });

    await client.connect(new TransportV2(http.url));

    const aborter = new AbortController();

    setTimeout(() => aborter.abort(), 40);

    await inContext(audit, async () => {
      await client.callTool({ name: 'get_weather', arguments: { location: 'Accra' } });
      await client.callTool({ name: 'broken', arguments: {} });
      await client.callTool({ name: 'nope', arguments: {} }).catch(() => undefined);
      await client
        .callTool({ name: 'slow', arguments: {} }, { timeout: 40 })
        .catch(() => undefined);
      await client
        .callTool({ name: 'slow', arguments: {} }, { signal: aborter.signal })
        .catch(() => undefined);
    });
    await client.close();
    await http.close();

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(calls.map(outcomeOf)).toEqual([
      { tool: 'get_weather', outcome: 'succeeded', errorCode: undefined },
      { tool: 'broken', outcome: 'tool_error', errorCode: undefined },
      { tool: 'nope', outcome: 'protocol_error', errorCode: -32602 },
      { tool: 'slow', outcome: 'timeout', errorCode: 'REQUEST_TIMEOUT' },
      { tool: 'slow', outcome: 'cancelled', errorCode: undefined },
    ]);
    expect(metadataOf(calls[0]!)).toMatchObject({ arguments: { location: 'Accra' } });
    expect(JSON.stringify(calls)).not.toContain('Sunny');
  });
});

describe('auditMcpClient and readOnlyHint', () => {
  it('reads the hint of the tool, keeps the option as an override, and lists only once', async () => {
    const http = await startServer();
    const audit = agentAudit();
    const raw = new ClientV2({ name: 'agent', version: '1.0.0' });
    let listed = 0;
    const list = raw.listTools.bind(raw);

    raw.listTools = ((...args: Parameters<typeof list>) => {
      listed += 1;

      return list(...args);
    }) as typeof raw.listTools;

    const client = auditMcpClient(audit, raw);

    await client.connect(new TransportV2(http.url));
    await inContext(audit, async () => {
      await client.callTool({ name: 'list_things', arguments: {} });
      await client.callTool({ name: 'get_weather', arguments: { location: 'Accra' } });
    });

    const overriding = auditMcpClient(audit, new ClientV2({ name: 'agent', version: '1.0.0' }), {
      readOnly: ['get_weather'],
    });

    await overriding.connect(new TransportV2(http.url));
    await inContext(audit, () =>
      overriding.callTool({ name: 'get_weather', arguments: { location: 'Kumasi' } }),
    );
    await client.close();
    await overriding.close();
    await http.close();

    expect(listed).toBe(1);
    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(2);
    expect(
      (await entriesOf(audit, 'agent.tool_called')).map((entry) => metadataOf(entry).tool),
    ).toEqual(['get_weather']);
  });
});

describe('auditMcpClient on the MCP SDK v1 client', () => {
  it('logs a call, a protocol error, a timeout (-32001) and an abort', async () => {
    const http = await startServer();
    const audit = agentAudit();
    const client = auditMcpClient(audit, new ClientV1({ name: 'agent', version: '1.0.0' }));

    await client.connect(new TransportV1(http.url));

    const aborter = new AbortController();

    setTimeout(() => aborter.abort(), 40);

    await inContext(audit, async () => {
      await client.callTool({ name: 'get_weather', arguments: { location: 'Accra' } });
      await client.callTool({ name: 'nope', arguments: {} }).catch(() => undefined);
      await client
        .callTool({ name: 'slow', arguments: {} }, undefined, { timeout: 40 })
        .catch(() => undefined);
      await client
        .callTool({ name: 'slow', arguments: {} }, undefined, { signal: aborter.signal })
        .catch(() => undefined);
    });
    await client.close();
    await http.close();

    expect((await entriesOf(audit, 'agent.tool_called')).map(outcomeOf)).toEqual([
      { tool: 'get_weather', outcome: 'succeeded', errorCode: undefined },
      { tool: 'nope', outcome: 'protocol_error', errorCode: -32602 },
      { tool: 'slow', outcome: 'timeout', errorCode: -32001 },
      { tool: 'slow', outcome: 'cancelled', errorCode: undefined },
    ]);
  });
});

describe('auditMcpClient on the @ai-sdk/mcp client', () => {
  it('logs a call once, and a timeout, whatever the client retries inside', async () => {
    const http = await startServer();
    const audit = agentAudit();
    const client = auditMcpClient(
      audit,
      await createMCPClient({ transport: { type: 'http', url: http.url.href } }),
    );

    await inContext(audit, async () => {
      await client.callTool({ name: 'get_weather', arguments: { location: 'Accra' } });
      await client.callTool({ name: 'nope', arguments: {} }).catch(() => undefined);
      await client
        .callTool({ name: 'slow', arguments: {}, options: { timeout: 40 } })
        .catch(() => undefined);

      const tools = await client.tools();

      await (
        tools.get_weather as unknown as {
          execute: (input: unknown, options: unknown) => Promise<unknown>;
        }
      ).execute({ location: 'Kumasi' }, { toolCallId: 't1', messages: [] });
    });
    await client.close();
    await http.close();

    expect((await entriesOf(audit, 'agent.tool_called')).map(outcomeOf)).toEqual([
      { tool: 'get_weather', outcome: 'succeeded', errorCode: undefined },
      { tool: 'nope', outcome: 'protocol_error', errorCode: -32602 },
      { tool: 'slow', outcome: 'timeout', errorCode: undefined },
      { tool: 'get_weather', outcome: 'succeeded', errorCode: undefined },
    ]);
  });

  it('logs an AI SDK tool that calls this client once', async () => {
    const http = await startServer();
    const audit = agentAudit();
    const client = auditMcpClient(
      audit,
      await createMCPClient({ transport: { type: 'http', url: http.url.href } }),
    );

    await inContext(audit, () =>
      auditToolCall(audit, { tool: 'get_weather' }, () =>
        client.callTool({ name: 'get_weather', arguments: { location: 'Accra' } }),
      ),
    );
    await client.close();
    await http.close();

    expect(await entriesOf(audit, 'agent.tool_called')).toHaveLength(1);
  });
});

describe('auditMcpClient with results the SDKs do not give here', () => {
  function fake(result: unknown) {
    return { callTool: async (_params: unknown) => result };
  }

  it('reads each outcome the MCP specification defines', async () => {
    const audit = agentAudit();
    const { params } = mcp.request;
    const results = [
      mcp.response.result,
      mcp.toolError.result,
      mcp.inputRequiredResponse.result,
      { toolResult: { isError: true } },
    ];

    await inContext(audit, async () => {
      for (const result of results) {
        await auditMcpClient(audit, fake(result)).callTool({
          name: params.name,
          arguments: params.arguments,
        });
      }
    });

    expect(
      (await entriesOf(audit, 'agent.tool_called')).map((entry) => metadataOf(entry).outcome),
    ).toEqual(['succeeded', 'tool_error', 'input_required', 'succeeded']);
  });

  it('logs a call a served tool forwards to another server as its own call', async () => {
    const audit = agentAudit();
    const upstream = auditMcpClient(audit, fake({ content: [] }));

    await inContext(audit, () =>
      trackToolCall(
        { tool: 'search' },
        () => auditToolCall(audit, { tool: 'search' }, () => upstream.callTool({ name: 'search' })),
        { audit, side: 'served' },
      ),
    );

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(calls).toHaveLength(2);
    expect(new Set(calls.map((entry) => entry.callId)).size).toBe(2);
  });

  it('joins an outbound call to the same tool inside another one: one entry', async () => {
    const audit = agentAudit();
    const inner = auditMcpClient(audit, fake({ content: [] }));
    const outer = auditMcpClient(audit, {
      callTool: async (_params: unknown) => inner.callTool({ name: 'a' }),
    });

    await inContext(audit, () => outer.callTool({ name: 'a' }));

    expect(await entriesOf(audit, 'agent.tool_called')).toHaveLength(1);
  });

  describe('looking up read-only hints', () => {
    const readTool = { name: 'r', annotations: { readOnlyHint: true } };

    async function reads(raw: object, calls = 1) {
      const audit = agentAudit();
      const client = auditMcpClient(audit, raw as never);

      await inContext(audit, async () => {
        for (let i = 0; i < calls; i += 1) {
          await (client as ReturnType<typeof fake>).callTool({ name: 'r' });
        }
      });

      return (await audit.entries()).filter((entry) => entry.action.startsWith('agent.tool_'));
    }

    it('never makes the tool wait for a list that hangs', async () => {
      let ran = false;
      const raw = {
        callTool: async () => {
          ran = true;

          return {};
        },
        listTools: () => new Promise(() => {}),
      };

      const started = Date.now();
      const entries = await reads(raw);

      expect(ran).toBe(true);
      expect(Date.now() - started).toBeLessThan(4000);
      expect(entries.map((entry) => entry.action)).toEqual(['agent.tool_called']);
    }, 10_000);

    it('is not blocked for good by a failed list, and waits before it tries again', async () => {
      let listed = 0;
      const raw = {
        callTool: async () => ({}),
        listTools: async () => {
          listed += 1;

          if (listed === 1) throw new Error('down');

          return { tools: [readTool] };
        },
      };

      await reads(raw, 2);

      expect(listed).toBe(1);
    });

    it('reads every page', async () => {
      const raw = {
        callTool: async () => ({}),
        listTools: async (page?: { params?: { cursor?: string } }) => {
          if (page?.params?.cursor === undefined) {
            return { tools: [{ name: 'a' }], nextCursor: 'next' };
          }

          return { tools: [readTool] };
        },
      };

      const entries = await reads(raw);

      expect(entries.map((entry) => entry.action)).toEqual(['agent.tool_read']);
    });

    it('does not list without an agent in the context', async () => {
      let listed = 0;
      const audit = agentAudit();
      const client = auditMcpClient(audit, {
        callTool: async (_params: unknown) => ({}),
        listTools: async () => {
          listed += 1;

          return { tools: [] };
        },
      });

      await expect(client.callTool({ name: 'r' })).rejects.toThrow(AuditConfigError);
      expect(listed).toBe(0);
    });
  });

  it('refuses to audit a client twice', () => {
    const audit = agentAudit();
    const client = auditMcpClient(audit, fake({}));

    expect(() => auditMcpClient(audit, client)).toThrow(AuditConfigError);
  });
});
