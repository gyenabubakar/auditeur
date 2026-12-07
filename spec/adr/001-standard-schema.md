# ADR 001: Validation uses Standard Schema

Status: accepted

## Context

Event payloads (`changes`, `metadata`) need runtime validation. Requiring one library, such as
zod, would force it on every app, and many apps already use valibot, arktype or another
library.

## Decision

auditeur validates through [Standard Schema](https://standardschema.dev), the shared interface
that zod (3.24 and later), valibot, arktype and others implement. auditeur has no runtime
dependency on any of them.

## Consequences

- Apps keep the validation library they already use.
- Privacy markers cannot wrap a schema node inline: a wrapper around a zod type is not a zod
  type, so it would break `z.object`. Markers are declared by **typed path** instead, such as
  `privacy: { 'changes.url': secret() }`, and a typo in a path is a compile error.
