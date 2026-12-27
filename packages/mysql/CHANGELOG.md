# @auditeur/mysql

## 0.1.0-alpha.1

### Patch Changes

- b7badb3: The README now shows on each package's npm page. No code changed.
- Updated dependencies [b7badb3]
  - auditeur@0.1.0-alpha.4

## 0.1.0-alpha.0

### Minor Changes

- 6cc92e4: New package: the audit log in MySQL (8.0.19 or later), through `mysql2` (`@auditeur/mysql/mysql2`) or Drizzle (`@auditeur/mysql/drizzle`). It passes the same adapter tests as Postgres: entries in your own transaction, the hash chain, encryption and erasure, holds, retention, streams, split storage and the CLI. MariaDB is not supported, a tenant ID can have at most 191 characters, and roles, partitions and `dev.auditedTables` stay Postgres-only.

### Patch Changes

- 98d6aac: New descriptions and keywords on npm, so the packages are easier to find. No code changed.
- Updated dependencies [abd47d7]
- Updated dependencies [98d6aac]
- Updated dependencies [6cc92e4]
  - auditeur@0.1.0-alpha.3
