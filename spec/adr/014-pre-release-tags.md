# ADR 014: Pre-releases use the npm tag that matches their label

Status: replaced by [ADR 017](./017-pre-releases-on-latest.md)

## Context

auditeur's first releases are pre-releases of `1.0.0`. One option was to publish every
pre-release under a single npm tag, `next`. Releases are made with Changesets, whose
pre-release mode uses one name for both the version label and the npm tag, so
`1.0.0-alpha.N` versions can only be published under the `alpha` tag.

## Decision

- A pre-release is published under the npm tag that matches its label: `1.0.0-alpha.N` under
  `alpha`, and the same for any later label, such as `beta`.
- `latest` stays on the `0.0.0` placeholder until `1.0.0`.
- Changesets numbers pre-releases from 0, so the first one is `1.0.0-alpha.0`.

## Consequences

- Testers install `auditeur@alpha`, not `auditeur@next`.
- A plain `npm install auditeur` never gets a pre-release.
