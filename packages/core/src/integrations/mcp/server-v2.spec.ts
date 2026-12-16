import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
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
  TENANT,
  updateDocument,
} from '~/integrations/_test/agents.ts';
import { serve } from '~/integrations/_test/http.ts';
import { stdioPair } from '~/integrations/_test/stdio.ts';
import { agentDenied, auditToolCall, denyToolCall } from '~/integrations/agents/index.ts';
import type { AgentAudit } from '~/integrations/_test/agents.ts';
import { auditMcpExtension, auditMcpServer } from './index.ts';
import type { AuditMcpServerOptions } from './index.ts';

/*
 * MCP v2 (@modelcontextprotocol/server 2.5) over real HTTP: the context set around the
 * request reaches the tool, every call is one entry, and what the tool writes carries the
 * call's id.
 */

function textOf(result: unknown): string {
  return ((result as { content: { text: string }[] }).content[0] as { text: string }).text;
}

/** What Sociales does: a tool runner that catches every error, and calls a nested function. */
function registerSocialesTools(server: McpServer, audit: AgentAudit): void {
  async function runTool<R>(work: () => Promise<R>) {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(await work()) }] };
    } catch (error) {
      if (error instanceof Error && error.message === 'plan_limit') denyToolCall('plan_limit');

      return { content: [{ type: 'text' as const, text: String(error) }], isError: true };
    }
  }

  server.registerTool(
    'update_document',
    { description: 'Update a document', inputSchema: z.object({ title: z.string() }) },
    ({ title }) => runTool(async () => (await updateDocument(audit, title)).id),
  );
  server.registerTool(
    'send_invoice',
    { description: 'Send an invoice', inputSchema: z.object({ id: z.string() }) },
    () =>
      runTool(async () => {
        throw new Error('plan_limit');
      }),
  );
  server.registerTool(
    'list_documents',
    {
      description: 'List documents',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => runTool(async () => ['doc_1']),
  );
  server
    .registerTool(
      'export_all',
      { description: 'Export everything', inputSchema: z.object({}) },
      () =>
        runTool(async () => {
          await audit.entries();

          return 'done';
        }),
    )
    .disable();
}

interface Running {
  client: Client;
  close(): Promise<void>;
}

async function run(
  audit: AgentAudit,
  options: AuditMcpServerOptions = {},
  setup: (server: McpServer) => void = (server) => registerSocialesTools(server, audit),
): Promise<Running> {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'app', version: '1.0.0' });

    auditMcpServer(audit, server, options);
    setup(server);

    return server;
  });
  const http = await serve((request) => inContext(audit, () => handler.fetch(request)));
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

describe('auditMcpServer on the MCP SDK v2, over HTTP', () => {
  it('logs one agent.tool_called per call, with the nested entry as the agent with the call id', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, { keep: { update_document: ['title'] } });

    const result = await client.callTool({ name: 'update_document', arguments: { title: 'Plan' } });

    await close();

    expect(result.isError).not.toBe(true);

    const calls = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(calls).toHaveLength(1);
    expect(metadataOf(calls[0]!)).toMatchObject({
      tool: 'update_document',
      arguments: { title: 'Plan' },
      maskedArguments: [],
      outcome: 'succeeded',
      readOnly: false,
    });
    expect(calls[0]!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
    expect(nested!.callId).toBe(calls[0]!.callId);

    expect(calls[0]!.callId).not.toBeNull();
  });

  it('never uses the JSON-RPC id as the call id: ids repeat, call ids do not', async () => {
    const audit = agentAudit();
    const first = await run(audit);
    const second = await run(audit);

    await first.client.callTool({ name: 'update_document', arguments: { title: 'A' } });
    await second.client.callTool({ name: 'update_document', arguments: { title: 'B' } });
    await first.close();
    await second.close();

    const ids = (await entriesOf(audit, 'agent.tool_called')).map((entry) => entry.callId);

    expect(new Set(ids).size).toBe(2);
    expect(ids.join('')).not.toMatch(/^\d+$/);
  });

  it('handles a tool that catches every error: a failure is tool_error, denyToolCall() is a denial', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit);

    const failed = await client.callTool({ name: 'send_invoice', arguments: { id: 'inv_1' } });

    await close();

    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain('plan_limit');
    expect(await allowedOf(audit, 'agent.tool_called')).toEqual([]);

    const denied = await audit.expectDenied(AgentToolCalled, { reason: 'plan_limit' });

    expect(metadataOf(denied)).toMatchObject({ tool: 'send_invoice', maskedArguments: ['id'] });
    expect(denied.callId).not.toBeNull();
  });

  it('logs a tool error with the message the tool threw, through the registerTool wrap', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, {}, (server) => {
      server.registerTool('crash', { description: 'x', inputSchema: z.object({}) }, async () => {
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      });
    });

    const result = await client.callTool({ name: 'crash', arguments: {} });

    await close();

    expect(result.isError).toBe(true);
    expect(metadataOf((await entriesOf(audit, 'agent.tool_called'))[0]!)).toMatchObject({
      tool: 'crash',
      outcome: 'tool_error',
      errorCode: 'ENOSPC',
      error: 'disk full',
    });
  });

  it('logs an unknown tool and a switched-off tool as protocol_error -32602', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit);

    await expect(client.callTool({ name: 'nope', arguments: {} })).rejects.toMatchObject({
      code: -32602,
    });
    await expect(client.callTool({ name: 'export_all', arguments: {} })).rejects.toMatchObject({
      code: -32602,
    });
    await close();

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(
      calls.map((entry) => [
        metadataOf(entry).tool,
        metadataOf(entry).outcome,
        metadataOf(entry).errorCode,
      ]),
    ).toEqual([
      ['nope', 'protocol_error', -32602],
      ['export_all', 'protocol_error', -32602],
    ]);
  });

  it('lets the app tell a switched-off tool from an unknown one, with denied', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, {
      denied: ({ tool, protocolError }) =>
        protocolError !== undefined && tool === 'export_all' ? 'tool_switched_off' : null,
    });

    await client.callTool({ name: 'nope', arguments: {} }).catch(() => undefined);
    await client.callTool({ name: 'export_all', arguments: {} }).catch(() => undefined);
    await close();

    expect(await allowedOf(audit, 'agent.tool_called')).toHaveLength(1);
    expect(
      metadataOf(await audit.expectDenied(AgentToolCalled, { reason: 'tool_switched_off' })).tool,
    ).toBe('export_all');
  });

  it('logs a tool marked readOnlyHint as agent.tool_read, and counts repeats', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit);

    for (let index = 0; index < 12; index += 1) {
      await client.callTool({ name: 'list_documents', arguments: {} });
    }

    await close();

    expect(await entriesOf(audit, 'agent.tool_called')).toEqual([]);
    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(10);
  });

  it('writes reads as agent.tool_called with reads: log, and nothing with reads: skip', async () => {
    for (const [reads, count] of [
      ['log', 2],
      ['skip', 0],
    ] as const) {
      const audit = agentAudit();
      const { client, close } = await run(audit, { reads });

      await client.callTool({ name: 'list_documents', arguments: {} });
      await client.callTool({ name: 'list_documents', arguments: {} });
      await close();

      expect(await entriesOf(audit, 'agent.tool_called'), reads).toHaveLength(count);
      expect(await entriesOf(audit, 'agent.tool_read'), reads).toHaveLength(0);
    }
  });

  it('takes readOnly from the app instead of the annotation when given', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, { readOnly: ['update_document'] });

    await client.callTool({ name: 'update_document', arguments: { title: 'x' } });
    await close();

    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(1);
  });

  it('logs calls to tools named like Object properties, with a keep record', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, { keep: { update_document: ['title'] } });

    for (const name of ['constructor', 'toString', '__proto__']) {
      await client.callTool({ name, arguments: { x: 1 } }).catch(() => undefined);
    }

    await close();

    expect(
      (await entriesOf(audit, 'agent.tool_called')).map((entry) => metadataOf(entry).tool),
    ).toEqual(['constructor', 'toString', '__proto__']);
  });

  it('runs a tool and logs it when a kept argument cannot be stored', async () => {
    const audit = agentAudit();
    let ran = 0;
    const { client, close } = await run(audit, { keep: ['bad'] }, (server) =>
      server.registerTool('a', { inputSchema: z.object({ bad: z.any() }) }, () => {
        ran += 1;

        return { content: [{ type: 'text' as const, text: 'ok' }] };
      }),
    );

    const result = await client.callTool({ name: 'a', arguments: { bad: { $evil: 1 } } });

    await close();

    expect(result.isError).not.toBe(true);
    expect(ran).toBe(1);

    const [call] = await entriesOf(audit, 'agent.tool_called');

    expect(metadataOf(call!)).toMatchObject({
      outcome: 'succeeded',
      arguments: {},
      maskedArguments: ['bad'],
      invalidArguments: ['bad'],
    });
  });

  it('joins an auditToolCall() for the same tool inside a tool: one entry, one call id', async () => {
    const audit = agentAudit();
    const { client, close } = await run(audit, {}, (server) =>
      server.registerTool('a', { inputSchema: z.object({}) }, () =>
        auditToolCall(audit, { tool: 'a' }, async () => {
          await updateDocument(audit, 'x');

          return { content: [{ type: 'text' as const, text: 'ok' }] };
        }),
      ),
    );

    await client.callTool({ name: 'a', arguments: {} });
    await close();

    const calls = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(calls).toHaveLength(1);
    expect(nested!.callId).toBe(calls[0]!.callId);
  });

  it('is the Sociales pattern end to end: gate, handler, tools, refusals', async () => {
    const audit = agentAudit();
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'sociales', version: '1.0.0' });

      auditMcpServer(audit, server, { keep: { update_document: ['title'] } });
      registerSocialesTools(server, audit);

      return server;
    });
    const planAllowed = { current: true };
    const http = await serve(async (request) => {
      // Auth: the assistant's connection becomes the agent, acting for its owner.
      return inContext(audit, async () => {
        // The plan gate runs before any tool: a refusal needs agentDenied.
        if (!planAllowed.current) {
          await agentDenied(audit, { reason: 'plan_gate', request });

          return new Response('plan required', { status: 402 });
        }

        return handler.fetch(request);
      });
    });
    const client = new Client({ name: 'assistant', version: '1.0.0' });

    await client.connect(new StreamableHTTPClientTransport(http.url));
    await client.callTool({ name: 'update_document', arguments: { title: 'Q1' } });
    await client.callTool({ name: 'send_invoice', arguments: { id: 'inv_1' } });
    await client.callTool({ name: 'export_all', arguments: {} }).catch(() => undefined);
    await client.callTool({ name: 'list_documents', arguments: {} });

    planAllowed.current = false;
    await client
      .callTool({ name: 'update_document', arguments: { title: 'Q2' } })
      .catch(() => undefined);
    await client.close();
    await http.close();

    const all = await audit.entries();
    const calls = all.filter((entry) => entry.action === 'agent.tool_called');
    const summary = calls.map((entry) => [
      metadataOf(entry).tool,
      entry.outcome,
      entry.denialReason ?? metadataOf(entry).outcome,
    ]);

    expect(summary).toEqual([
      ['update_document', 'allowed', 'succeeded'],
      ['send_invoice', 'denied', 'plan_limit'],
      ['export_all', 'allowed', 'protocol_error'],
      ['update_document', 'denied', 'plan_gate'],
    ]);
    expect(all.filter((entry) => entry.action === 'agent.tool_read')).toHaveLength(1);

    const nested = all.filter((entry) => entry.action === 'document.updated');

    expect(nested).toHaveLength(1);
    expect(nested[0]!.callId).toBe(calls[0]!.callId);
    expect(nested[0]!.actor).toMatchObject({
      type: 'agent',
      id: AGENT.id,
      onBehalfOf: { id: ADA.id },
    });
    expect(calls[3]!.callId).toBeNull();
    expect(metadataOf(calls[3]!)).toMatchObject({
      tool: 'update_document',
      maskedArguments: ['title'],
    });
  });

  it('works as a ServerExtension too', async () => {
    const audit = agentAudit();
    const handler = createMcpHandler(() => {
      const server = new McpServer(
        { name: 'app', version: '1.0.0' },
        {
          extensions: [auditMcpExtension(audit, { keep: ['title'] })],
        },
      );

      registerSocialesTools(server, audit);

      return server;
    });
    const http = await serve((request) => inContext(audit, () => handler.fetch(request)));
    const client = new Client({ name: 'assistant', version: '1.0.0' });

    await client.connect(new StreamableHTTPClientTransport(http.url));
    await client.callTool({ name: 'update_document', arguments: { title: 'Plan' } });
    await client.close();
    await http.close();

    const [call] = await entriesOf(audit, 'agent.tool_called');

    expect(metadataOf(call!)).toMatchObject({
      tool: 'update_document',
      arguments: { title: 'Plan' },
    });
  });

  it('refuses to audit a server twice, and runs no tool without an agent in the context', async () => {
    const audit = agentAudit();
    const server = new McpServer({ name: 'app', version: '1.0.0' });

    auditMcpServer(audit, server);

    expect(() => auditMcpServer(audit, server)).toThrow(AuditConfigError);

    const handler = createMcpHandler(() => {
      const fresh = new McpServer({ name: 'app', version: '1.0.0' });

      auditMcpServer(audit, fresh);
      registerSocialesTools(fresh, audit);

      return fresh;
    });
    const http = await serve((request) => handler.fetch(request));
    const client = new Client({ name: 'assistant', version: '1.0.0' });

    await client.connect(new StreamableHTTPClientTransport(http.url));

    const result = await client
      .callTool({ name: 'update_document', arguments: { title: 'x' } })
      .catch((error: unknown) => error);

    await client.close();
    await http.close();

    expect(String(result)).toMatch(/No agent in the context/);
    expect(await audit.entries()).toEqual([]);
  });
});

describe('auditMcpServer on the MCP SDK v2, over stdio', () => {
  async function send(pair: ReturnType<typeof stdioPair>, id: number, tool: string) {
    pair.send({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: tool, arguments: { title: 'From stdio' } },
    });

    return pair.next();
  }

  async function start(audit: AgentAudit, options: AuditMcpServerOptions) {
    const pair = stdioPair();

    // The context is set around the start, as an app would: stdio does not carry it to the tools.
    await inContext(audit, async () => {
      serveStdio(
        () => {
          const server = new McpServer({ name: 'app', version: '1.0.0' });

          auditMcpServer(audit, server, options);
          registerSocialesTools(server, audit);

          return server;
        },
        { transport: new StdioServerTransport(pair.stdin, pair.stdout) },
      );
    });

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

  it('loses the context set around serveStdio(): the tool runs without the agent', async () => {
    const audit = agentAudit();
    const pair = await start(audit, {});
    const reply = await send(pair, 1, 'update_document');

    expect(JSON.stringify(reply)).toMatch(/No agent in the context/);
    pair.stdin.end();
  });

  it('enters the context per call with the context option', async () => {
    const audit = agentAudit();
    const pair = await start(audit, {
      context: () => ({ tenantId: TENANT, actor: { type: 'user', user: ADA }, agent: AGENT }),
    });
    const reply = await send(pair, 1, 'update_document');

    expect(reply.result.isError).not.toBe(true);

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(call!)).toMatchObject({ tool: 'update_document', outcome: 'succeeded' });
    expect(nested!.callId).toBe(call!.callId);
    expect(nested!.actor).toMatchObject({ type: 'agent', id: AGENT.id });
    pair.stdin.end();
  });
});
