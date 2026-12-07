# ADR 007: No HTTP handlers, no plugin system

Status: accepted

## Context

Audit log products often ship HTTP endpoints and a plugin system. Endpoints tie the library
to web frameworks. Plugins add lifecycle hooks and hidden behavior that is hard to test.

## Decision

- Core exposes functions (`query`, `export`, `evidence` and so on). How they are served is
  the app's choice. Permission and tenant checks live inside the functions, so no caller can
  skip them.
- Extension happens through four interfaces: `DatabaseAdapter`, `KeyStore`, `Anchor` and
  `Destination`. Ready-made events and integrations are plain modules and functions.

## Consequences

- Apps write a few lines of routing for each function they expose.
- Behavior is visible in plain imports, and each interface can be tested on its own.
