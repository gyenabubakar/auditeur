# @auditeur/sqlite

## 0.1.0-alpha.1

### Patch Changes

- b7badb3: The README now shows on each package's npm page. No code changed.
- Updated dependencies [b7badb3]
  - auditeur@0.1.0-alpha.4

## 0.1.0-alpha.0

### Minor Changes

- 6cc92e4: New package: the audit log in a SQLite file or on Turso, through `@libsql/client` (`@auditeur/sqlite/libsql`) or Drizzle (`@auditeur/sqlite/drizzle`). It passes the same adapter tests as Postgres, with one difference: SQLite lets one transaction write at a time, so a denial cannot commit while your own transaction is open, and fails with `SQLITE_BUSY` after 5 seconds. `waitingClient()` makes your own writes to a database file wait for each other: without it, `@libsql/client` 0.18 can lose writes after it finds the file busy. `better-sqlite3`, `node:sqlite`, `bun:sqlite` and Cloudflare D1 are not supported.

### Patch Changes

- 98d6aac: New descriptions and keywords on npm, so the packages are easier to find. No code changed.
- Updated dependencies [abd47d7]
- Updated dependencies [98d6aac]
- Updated dependencies [6cc92e4]
  - auditeur@0.1.0-alpha.3
