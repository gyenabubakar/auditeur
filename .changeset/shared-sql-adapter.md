---
'auditeur': minor
'@auditeur/postgres': patch
---

The parts of the Postgres adapter that every SQL database shares are now in `auditeur/sql` and `auditeur/sql/cli`, for the new `@auditeur/mysql` and `@auditeur/sqlite`. The CLI picks the package by the database URL; `auditeur generate` takes `--database` when it cannot tell. Adapters have a new optional capability, `singleWriter`, for a database where one transaction writes at a time. The Postgres SQL and tables did not change. Breaking: `@auditeur/postgres` no longer exports `sqlKeyStore` and `KeyStoreConnection` (use the adapter's `keyStore`), and `@auditeur/postgres/cli` no longer exports `processIo` and `Io`, which are in `auditeur/sql/cli`.
