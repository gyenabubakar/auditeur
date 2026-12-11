// Shows that `toolCallInput()` takes the result of the MCP SDK's `client.callTool()` as it is,
// including its `{ toolResult }` shape for servers older than protocol revision 2024-11-05.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CompatibilityCallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toolCallInput } from '~/integrations/agents.ts';

declare const client: Client;

const result = await client.callTool({ name: 'get_weather', arguments: { location: 'Accra' } });
toolCallInput({ tool: 'get_weather', result });

declare const compat: CompatibilityCallToolResult;
toolCallInput({ tool: 'get_weather', result: compat });

// @ts-expect-error `isError` must be a boolean.
toolCallInput({ tool: 'get_weather', result: { isError: 'yes' } });
