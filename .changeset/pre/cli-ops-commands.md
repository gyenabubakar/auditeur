---
'auditeur': minor
'@auditeur/postgres': minor
---

New CLI commands, so an operator needs no script for these:

- `auditeur keys kek` prints a new KEK for `AUDITEUR_KEK`, alone on stdout.
- `auditeur holds` lists the holds not released yet, with the ID `release` needs (`--all` for released ones too).
- `auditeur certificate --entry <id>` prints an erasure's signed certificate, from the `eventId` that `erase` printed. `--keys <jwks file>` checks its signature with your public keys alone.
- `auditeur export-bundle` prints a tenant's bundle for `verify --bundle`, with `--from`/`--to` or `--entry`, and `--keys` to put your public keys in it. It exits 1 when nothing in the range is sealed.
- `auditeur deliver` and `auditeur forward` run `deliver()` and `forward()` on the instance from `--config`: once, or with `--watch` until stopped.

`exportBundle()` now refuses `eventId` together with `from` or `to`, with `AuditValidationError`, instead of ignoring the range.
