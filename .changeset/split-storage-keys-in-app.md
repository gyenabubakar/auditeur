---
'auditeur': minor
'@auditeur/postgres': minor
---

Split storage: app writes no longer need the log database. The data keys (`auditeur_keys`) and the coalescing counters (`auditeur_coalesce`) now live in the app database, next to the outbox, and are written in the app's transaction, so a write commits while the log database is down, a rolled-back write leaves no key behind, and a rolled-back write is no longer counted by coalescing. Coalescing summaries go to the outbox. The log database holds no keys.

Breaking: the option is now `storage: { log }` (was `storage: { remote }`). Everything that decrypts or touches keys (`query()`, `exportForSubject()`, `evidence()`, `erase()`, `redact()`, `purge()`, `hold()`, `rewrapKeys()`, `deliver()`) needs both databases. `erase()` and `redact()` destroy the keys in the app database before the log database's transaction commits, and a purge deletes the keys of purged entries there (`forgetKeys()`, a new adapter method), keeping a person's key while the outbox still mentions them. `health()` reports the problems of both databases. `KeyStore.destroy()` now returns the kids it destroyed, and adapter requests take `destroyKeys`, `forgetKeys` and `outbox` for this.

`@auditeur/postgres`: `migrate()`, `MIGRATIONS` and `rolesSql()` take `storage: 'app' | 'log'` to create only that database's tables and grants, and record the side in `auditeur_meta`; the CLI takes `--storage app|log` on `generate` and `migrate`, and `--log-url` (or `AUDITEUR_LOG_DATABASE_URL`) on the privacy and retention commands. An adapter on one side of a split pair refuses what belongs to the other with an `AuditConfigError` that says which database it is and what to pass. `auditeur_purge_cleanup()` now returns `{ next, entries, subjects }` as `jsonb`.
