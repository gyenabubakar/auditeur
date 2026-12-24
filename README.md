# auditeur

Open-source audit logs for TypeScript, stored in your own Postgres, MySQL or SQLite:
tamper-evident, verifiable, built for SOC 2, ISO 27001, HIPAA and GDPR.

Read the docs at [auditeur.gyen.dev](https://auditeur.gyen.dev).

| Package                                   | What it is                                                     |
| ----------------------------------------- | -------------------------------------------------------------- |
| [`auditeur`](packages/core)               | The core: events, encryption, hashing, reads and the CLI.      |
| [`@auditeur/postgres`](packages/postgres) | Postgres storage: tables, the write path, the sealer and keys. |
| [`@auditeur/mysql`](packages/mysql)       | MySQL storage, through mysql2 or Drizzle.                      |
| [`@auditeur/sqlite`](packages/sqlite)     | SQLite and Turso storage, through libSQL or Drizzle.           |
| [`@auditeur/svelte`](packages/svelte)     | Headless Svelte 5 state for the audit log blocks.              |

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md). Please do not open a public issue.

## License

MIT
