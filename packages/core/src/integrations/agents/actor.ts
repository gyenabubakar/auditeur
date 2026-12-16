import type { ActorInput, UserRef } from '~/events/inputs.ts';

export interface AgentActorOptions {
  /** The agent, such as `support-bot` or an MCP client's name. */
  name: string;
  /** A stable id: the connection, OAuth client or API key. */
  id?: string | null | undefined;
  /** The name is proven, not only claimed. */
  verified?: boolean | undefined;
  /** The user the agent acts for, when there is one. */
  onBehalfOf?: UserRef | null | undefined;
}

/** An AI agent as the actor. */
export function agentActor(options: AgentActorOptions): ActorInput {
  return {
    type: 'agent',
    name: options.name,
    id: options.id ?? null,
    verified: options.verified === true,
    onBehalfOf: options.onBehalfOf ?? null,
  };
}
