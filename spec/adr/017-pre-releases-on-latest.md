# ADR 017: Pre-releases go to `latest`

Status: accepted. Replaces [ADR 014](./014-pre-release-tags.md).

## Context

ADR 014 kept `latest` on the empty `0.0.0` placeholder until the first stable version, so a plain
`npm install auditeur` installed nothing useful, and the docs had to name a tag everywhere. A
manual job then moved `latest` to each approved pre-release. That left every npm page without a
README: npm takes it from a version published to `latest`, not from a tag moved later.

## Decision

- Until the first stable version, every pre-release is published straight to `latest`.
- The version still says what it is: `0.1.0-alpha.N`. Changesets stays in pre-release mode for
  that, and `pnpm release` removes `.changeset/pre.json` just before it publishes, because
  Changesets would otherwise use the `alpha` tag.
- After the first stable version, pre-releases need a tag of their own again, so that `latest`
  stays stable. Change `pnpm release` then.

## Consequences

- A plain `npm install auditeur` gets the newest pre-release.
- The `alpha` tag stays on the versions published before this decision. Nothing should use it.
- Approving a version on npm is the last step of a release.
