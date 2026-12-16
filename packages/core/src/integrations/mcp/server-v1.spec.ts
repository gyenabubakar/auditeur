import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { AgentToolCalled } from '~/catalog/agents.ts';
import {
  ADA,
  AGENT,
  agentAudit,
  allowedOf,
  entriesOf,
  inContext,
  metadataOf,
  TENANT,
  updateDocument,
} from '~/integrations/_test/agents.ts';
import { serve } from '~/integrations/_test/http.ts';
import { stdioPair } from '~/integrations/_test/stdio.ts';
import { denyToolCall } from '~/integrations/agents/index.ts';
import type { AgentAudit } from '~/integrations/_test/agents.ts';
import { auditMcpServer } from './index.ts';
import type { AuditMcpServerOptions, McpCallSummary } from './index.ts';

/*
 * MCP v1 (@modelcontextprotocol/sdk 1.32) over real HTTP, as a stateless server: a new server
 * and transport for each request.
 */

function registerTools(server: McpServer, audit: AgentAudit): void {
  server.registerTool(
    'update_document',
    { description: 'Update a document', inputSchema: { title: z.string() } },
    async ({ title }) => {
      try {
        return { content: [{ type: 'text', text: (await updateDocument(audit, title)).id }] };
      } catch (error) {
        return { content: [{ type: 'text', text: String(error) }], isError: true };
      }
    },
  );
  server.registerTool(
    'send_invoice',
    { description: 'Send an invoice', inputSchema: { id: z.string() } },
    async () => {
      try {
        throw new Error('plan_limit');
      } catch (error) {
        denyToolCall('plan_limit');

        return { content: [{ type: 'text', text: String(error) }], isError: true };
      }
    },
  );
  server.registerTool(
    'list_documents',
    { description: 'List', inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => ({ content: [{ type: 'text', text: '[]' }] }),
  );
  server.registerTool('crash', { description: 'x', inputSchema: {} }, async () => {
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  });
  server
    .registerTool('export_all', { description: 'x', inputSchema: {} }, async () => ({
      content: [{ type: 'text', text: 'x' }],
    }))
    .disable();
}

interface ErrorResult {
  isError?: boolean;
}

function refusedWhenSwitchedOff(call: McpCallSummary): string | null {
  const result = call.result as ErrorResult | undefined;

  if (call.tool === 'export_all' && result?.isError === true) return 'tool_switched_off';

  return null;
}

interface RunOptions {
  options?: AuditMcpServerOptions;
  setup?: (server: McpServer, audit: AgentAudit) => void;
  /** Audit the server before its tools are registered (default), or after. */
  auditFirst?: boolean;
}

async function run(audit: AgentAudit, config: RunOptions = {}) {
  const options = config.options ?? {};
  const setup = config.setup ?? registerTools;
  const auditFirst = config.auditFirst ?? true;
  const http = await serve(async (request) => {
    const server = new McpServer({ name: 'app', version: '1.0.0' });

    if (auditFirst) auditMcpServer(audit, server, options);

    setup(server, audit);

    if (!auditFirst) auditMcpServer(audit, server, options);

    const transport = new WebStandardStreamableHTTPServerTransport({
      // Stateless: no session id, the SDK's own wording for it is `undefined`.
      sessionIdGenerator: undefined as never,
      enableJsonResponse: true,
    });

    await server.connect(transport);

    return inContext(audit, () => transport.handleRequest(request));
  });
  const client = new Client({ name: 'assistant', version: '1.0.0' });

  await client.connect(new StreamableHTTPClientTransport(http.url));

  return {
    client,
    close: async () => {
      await client.close();
      await http.close();
    },
  };
}

describe('auditMcpServer on the MCP SDK v1, over HTTP', () => {
  it('logs one agent.tool_called per call, and the nested entry as the agent with the call id', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, { options: { keep: ['title'] } });

    await client.callTool({ name: 'update_document', arguments: { title: 'Plan' } });
    await close();

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(await entriesOf(audit, 'agent.tool_called')).toHaveLength(1);
    expect(metadataOf(call!)).toMatchObject({
      tool: 'update_document',
      arguments: { title: 'Plan' },
      outcome: 'succeeded',
    });
    expect(nested!.callId).toBe(call!.callId);
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
  });

  it('sees tools registered after auditMcpServer() and before it', async () => {
    for (const auditFirst of [true, false]) {
      const audit = agentAudit();
      const { client, close } = await run(audit, { auditFirst });

      await client.callTool({ name: 'crash', arguments: {} });
      await close();

      expect(
        metadataOf((await entriesOf(audit, 'agent.tool_called'))[0]!),
        String(auditFirst),
      ).toMatchObject({
        tool: 'crash',
        outcome: 'tool_error',
        errorCode: 'ENOSPC',
        error: 'disk full',
      });
    }
  });

  it('logs the older tool() method too', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, {
      setup: (server) => {
        server.tool('legacy', 'An old style tool', { n: z.number() }, async () => {
          throw new Error('legacy failure');
        });
      },
    });

    await client.callTool({ name: 'legacy', arguments: { n: 1 } });
    await close();

    expect(metadataOf((await entriesOf(audit, 'agent.tool_called'))[0]!)).toMatchObject({
      tool: 'legacy',
      outcome: 'tool_error',
      error: 'legacy failure',
    });
  });

  it('shows an unknown tool, a switched-off tool and bad arguments only as tool_error', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit);

    await client.callTool({ name: 'nope', arguments: {} });
    await client.callTool({ name: 'export_all', arguments: {} });
    await client.callTool({ name: 'update_document', arguments: { title: 5 } });
    await close();

    const outcomes = (await entriesOf(audit, 'agent.tool_called')).map((entry) => [
      metadataOf(entry).tool,
      metadataOf(entry).outcome,
    ]);

    expect(outcomes).toEqual([
      ['nope', 'tool_error'],
      ['export_all', 'tool_error'],
      ['update_document', 'tool_error'],
    ]);
  });

  it('turns denyToolCall() into a denial, and lets denied decide from the result', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, {
      options: { denied: refusedWhenSwitchedOff },
    });

    await client.callTool({ name: 'send_invoice', arguments: { id: 'inv_1' } });
    await client.callTool({ name: 'export_all', arguments: {} });
    await close();

    expect(await allowedOf(audit, 'agent.tool_called')).toEqual([]);
    await audit.expectDenied(AgentToolCalled, { reason: 'plan_limit' });
    await audit.expectDenied(AgentToolCalled, { reason: 'tool_switched_off' });
  });

  it('logs a readOnlyHint tool as agent.tool_read', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit);

    await client.callTool({ name: 'list_documents', arguments: {} });
    await close();

    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(1);
    expect(await entriesOf(audit, 'agent.tool_called')).toEqual([]);
  });

  it('logs calls to a low-level Server, whose handler is set before or after', async () => {
    for (const auditFirst of [true, false]) {
      const audit = agentAudit();
      const http = await serve(async (request) => {
        const server = new Server(
          { name: 'low', version: '1.0.0' },
          { capabilities: { tools: {} } },
        );
        function wire() {
          server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
          server.setRequestHandler(CallToolRequestSchema, async () => {
            await updateDocument(audit, 'low');

            return { content: [{ type: 'text', text: 'ok' }] };
          });
        }

        if (auditFirst) auditMcpServer(audit, server);

        wire();

        if (!auditFirst) auditMcpServer(audit, server);

        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined as never,
          enableJsonResponse: true,
        });

        await server.connect(transport);

        return inContext(audit, () => transport.handleRequest(request));
      });
      const client = new Client({ name: 'assistant', version: '1.0.0' });

      await client.connect(new StreamableHTTPClientTransport(http.url));
      await client.callTool({ name: 'anything', arguments: { a: 1 } });
      await client.close();
      await http.close();

      const [call] = await entriesOf(audit, 'agent.tool_called');
      const [nested] = await entriesOf(audit, 'document.updated');

      expect(metadataOf(call!), String(auditFirst)).toMatchObject({
        tool: 'anything',
        outcome: 'succeeded',
      });
      expect(nested!.callId).toBe(call!.callId);
    }
  });
});

describe('auditMcpServer on the MCP SDK v1, over stdio', () => {
  async function start(audit: AgentAudit, options: AuditMcpServerOptions) {
    const pair = stdioPair();
    const server = new McpServer({ name: 'app', version: '1.0.0' });

    auditMcpServer(audit, server, options);
    registerTools(server, audit);

    await inContext(audit, () => server.connect(new StdioServerTransport(pair.stdin, pair.stdout)));

    pair.send({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'c', version: '1' },
      },
    });
    await pair.next();
    pair.send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    return pair;
  }

  function call(pair: ReturnType<typeof stdioPair>) {
    pair.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'update_document', arguments: { title: 'From stdio' } },
    });

    return pair.next();
  }

  it('loses the context set around connect(): the call fails without an agent', async () => {
    const audit = agentAudit();
    const pair = await start(audit, {});
    const reply = await call(pair);

    expect(JSON.stringify(reply)).toMatch(/No agent in the context/);
    pair.stdin.end();
  });

  it('enters the context per call with the context option', async () => {
    const audit = agentAudit();
    const pair = await start(audit, {
      context: () => ({ tenantId: TENANT, actor: { type: 'user', user: ADA }, agent: AGENT }),
    });
    const reply = await call(pair);

    expect(reply.result.isError).not.toBe(true);

    const [call1] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(nested!.callId).toBe(call1!.callId);
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id });
    pair.stdin.end();
  });

  it('passes what the SDK gives the handler to the context option, as a McpAgent would read its props', async () => {
    const audit = agentAudit();
    const seen: unknown[] = [];
    const props = { tenantId: TENANT, user: ADA, connection: 'conn_from_props' };
    const pair = await start(audit, {
      context: (extra) => {
        seen.push(extra);

        return {
          tenantId: props.tenantId,
          actor: { type: 'user', user: props.user },
          agent: { id: props.connection, name: 'Claude', verified: false, onBehalfOf: props.user },
        };
      },
    });

    await call(pair);

    expect(seen).toHaveLength(1);
    expect(typeof (seen[0] as { sendNotification: unknown }).sendNotification).toBe('function');
    expect((await entriesOf(audit, 'agent.tool_called'))[0]!.actor).toMatchObject({
      id: 'conn_from_props',
      verified: false,
    });
    pair.stdin.end();
  });
});
