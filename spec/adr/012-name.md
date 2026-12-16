# ADR 012: The name is auditeur

Status: accepted

## Context

The library needs one name across the repo, npm and the docs, from the first release.

## Decision

The name is **auditeur** (French for "auditor"):

- GitHub repo: `gyenabubakar/auditeur`
- npm: `auditeur` for core, and the `@auditeur` scope for the other packages
- Docs: `auditeur.gyen.dev`

## Consequences

- In code and docs, the name is `Auditeur` when it starts with a capital letter (`AuditeurError`)
  and `auditeur` when it starts with a lower-case letter (`auditeurConfig`, `@auditeur/postgres`).
