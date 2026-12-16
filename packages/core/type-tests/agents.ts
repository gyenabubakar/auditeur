// Shows that the agent adapters take the SDKs' own objects as they are, with
// `exactOptionalPropertyTypes` on, and give the same type back.
import type { MCPClient } from '@ai-sdk/mcp';
import type { Client as ClientV2 } from '@modelcontextprotocol/client';
import type { Client as ClientV1 } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpServer as ServerV1 } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServer as ServerV2 } from '@modelcontextprotocol/server';
import { auditMcpClient, auditMcpServer } from '~/integrations/mcp/index.ts';
import type { Auditeur } from '~/auditeur-types.ts';

declare const audit: Auditeur<unknown>;
declare const clientV1: ClientV1;
declare const clientV2: ClientV2;
declare const clientAi: MCPClient;
declare const serverV1: ServerV1;
declare const serverV2: ServerV2;

const checkedV1: ClientV1 = auditMcpClient(audit, clientV1);
const checkedV2: ClientV2 = auditMcpClient(audit, clientV2, {
  keep: { get_weather: ['location'] },
});
const checkedAi: MCPClient = auditMcpClient(audit, clientAi, { readOnly: ['get_weather'] });
const serverOne: ServerV1 = auditMcpServer(audit, serverV1, { reads: 'log' });
const serverTwo: ServerV2 = auditMcpServer(audit, serverV2, {
  denied: (call) => (call.protocolError === undefined ? null : `refused ${call.tool}`),
  context: () => undefined,
});

// @ts-expect-error `reads` is `coalesce`, `log` or `skip`.
auditMcpServer(audit, serverV2, { reads: 'always' });

export { checkedAi, checkedV1, checkedV2, serverOne, serverTwo };
