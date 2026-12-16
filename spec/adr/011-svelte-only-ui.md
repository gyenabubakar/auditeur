# ADR 011: The UI is for Svelte only

Status: accepted

## Context

auditeur ships ready-made screens for viewing the log and managing streams. Building them for
several frameworks multiplies the work, and the first app using auditeur is a SvelteKit app.

## Decision

The UI targets Svelte 5 and SvelteKit, as shadcn-svelte registry blocks that users copy into
their app.

## Consequences

- Users of other frameworks build their own screens for now.
- The filter parser and the data types the UI uses stay framework-free, so other frameworks
  can be added later without changing core.
