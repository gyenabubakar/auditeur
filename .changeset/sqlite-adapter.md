---
'@auditeur/sqlite': minor
---

New package: the audit log in a SQLite file or on Turso, through `@libsql/client` (`@auditeur/sqlite/libsql`) or Drizzle (`@auditeur/sqlite/drizzle`). It passes the same adapter tests as Postgres, with one difference: SQLite lets one transaction write at a time, so a denial cannot commit while your own transaction is open, and fails with `SQLITE_BUSY` after 5 seconds. `waitingClient()` makes your own writes to a database file wait for each other: without it, `@libsql/client` 0.18 can lose writes after it finds the file busy. `better-sqlite3`, `node:sqlite`, `bun:sqlite` and Cloudflare D1 are not supported.
