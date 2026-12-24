---
'@auditeur/mysql': minor
---

New package: the audit log in MySQL (8.0.19 or later), through `mysql2` (`@auditeur/mysql/mysql2`) or Drizzle (`@auditeur/mysql/drizzle`). It passes the same adapter tests as Postgres: entries in your own transaction, the hash chain, encryption and erasure, holds, retention, streams, split storage and the CLI. MariaDB is not supported, a tenant ID can have at most 191 characters, and roles, partitions and `dev.auditedTables` stay Postgres-only.
