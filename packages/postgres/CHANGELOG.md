# @auditeur/postgres

## 0.1.0-alpha.3

### Patch Changes

- b7badb3: The README now shows on each package's npm page. No code changed.
- Updated dependencies [b7badb3]
  - auditeur@0.1.0-alpha.4

## 0.1.0-alpha.2

### Minor Changes

- 6cc92e4: The parts of the Postgres adapter that every SQL database shares are now in `auditeur/sql` and `auditeur/sql/cli`, for the new `@auditeur/mysql` and `@auditeur/sqlite`. The CLI picks the package by the database URL; `auditeur generate` takes `--database` when it cannot tell. Adapters have a new optional capability, `singleWriter`, for a database where one transaction writes at a time. The Postgres SQL and tables did not change. Breaking: `@auditeur/postgres` no longer exports `sqlKeyStore` and `KeyStoreConnection` (use the adapter's `keyStore`), and `@auditeur/postgres/cli` no longer exports `processIo` and `Io`, which are in `auditeur/sql/cli`.

### Patch Changes

- 98d6aac: New descriptions and keywords on npm, so the packages are easier to find. No code changed.
- Updated dependencies [abd47d7]
- Updated dependencies [98d6aac]
- Updated dependencies [6cc92e4]
  - auditeur@0.1.0-alpha.3

## 0.1.0-alpha.1

### Minor Changes

- ab545e5: New CLI commands, so an operator needs no script for these:

  - `auditeur keys kek` prints a new KEK for `AUDITEUR_KEK`, alone on stdout.
  - `auditeur holds` lists the holds not released yet, with the ID `release` needs (`--all` for released ones too).
  - `auditeur certificate --entry <id>` prints an erasure's signed certificate, from the `eventId` that `erase` printed. `--keys <jwks file>` checks its signature with your public keys alone.
  - `auditeur export-bundle` prints a tenant's bundle for `verify --bundle`, with `--from`/`--to` or `--entry`, and `--keys` to put your public keys in it. It exits 1 when nothing in the range is sealed.
  - `auditeur deliver` and `auditeur forward` run `deliver()` and `forward()` on the instance from `--config`: once, or with `--watch` until stopped.

  `exportBundle()` now refuses `eventId` together with `from` or `to`, with `AuditValidationError`, instead of ignoring the range.

### Patch Changes

- Updated dependencies [ab545e5]
  - auditeur@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- f2eb3a6: The events table has three new search columns, `call_id`, `agent_id` and `agent_name`, with indexes, so `call:`, `agent:` and `agent_name:` filters read only the rows they return. Schema version 1 is changed in place (the Drizzle schema, `0001-tables.sql` and the column history too). The adapter passes the conformance suite version 8.
- 8f5d28c: `verifyBundle()` takes `anchors` and compares the bundle's checkpoints with their copies, so a bundle rewritten and signed again with the real key no longer passes (`anchor_disagrees`, `anchor_missing`, `checkpoint_missing`). `auditeur verify` takes `--anchor` (`s3://`, `r2://`, `file:` or an `https://` read URL), for a bundle and for the database.

  An anchor that already holds a different copy of a checkpoint, as after a database restore, no longer blocks every later checkpoint: the sealer asks the anchor first, keeps its copy, records the receipt with `disagrees` (new column in `auditeur_anchor_receipts`), reports it in `anchorErrors`, and goes on. `health()` counts these per anchor in `disagrees` and warns, and `coverage()` reports them.

- de4cf5c: Three gaps in write safety are closed. With split storage, `erase()` destroys the person's keys in one app-database transaction that first waits for writes that read them, and if an entry that mentions the person is in the outbox by then, it undoes itself, copies the outbox again and retries (up to 5 times, then `AuditAdapterError`), so the count and the holds check include that entry. A write outside a transaction (`deny()`, `standalone: true` events) now reads its keys and inserts in one short transaction of its own on a single connection, so a purge cleanup waits for it. A write takes the tenant's key lock before it inserts new directory rows (and only then), so transactions that insert them in opposite order no longer deadlock; the purge cleanup retries a batch that Postgres ends with a deadlock. The purge cleanup also no longer waits for a write that is using a person's key: it keeps that person's key and directory rows, so it cannot deadlock with a transaction that writes for several people. A write that loses the race to create a person's key, and then finds the winning key destroyed by an erasure, creates the key itself instead of failing with "No subject key".

  Database adapters have a new optional `ownTransaction()`. Adapters used as the app database of split storage need `destroySubjectKeys()`.

- 8f5d28c: A coalescing window keeps the event's `after` from when it opens (new `after` column in `auditeur_coalesce`), so a delivery worker that does not know the event writes the right `written` and `heldBack` counts in the summary, not `written: 0`.
- 8f5d28c: `audit.health()` reports the split-storage outbox in a new `outbox` field (`pending` and `oldestPendingMs`, `null` without split storage), and warns when an entry has waited there over a minute. Adapters with an outbox implement the new `intakeHealth()`.
- 8f5d28c: Retention: an entry whose event names no tier now stores `retention.default` when it is logged, not `null`, so a later change of the default, or a purge job with another default, does not move it. `purge()` and `retentionReport()` list entries stored under tiers that `retention.tiers` does not list in a new `unknownTiers` field, as no purge deletes them. `npx auditeur purge` and `npx auditeur retention` print a line for each such tier and exit with code 1.
- 8f5d28c: Split storage: app writes no longer need the log database. The data keys (`auditeur_keys`) and the coalescing counters (`auditeur_coalesce`) now live in the app database, next to the outbox, and are written in the app's transaction, so a write commits while the log database is down, a rolled-back write leaves no key behind, and a rolled-back write is no longer counted by coalescing. Coalescing summaries go to the outbox. The log database holds no keys.

  Breaking: the option is now `storage: { log }` (was `storage: { remote }`). Everything that decrypts or touches keys (`query()`, `exportForSubject()`, `evidence()`, `erase()`, `redact()`, `purge()`, `hold()`, `rewrapKeys()`, `deliver()`) needs both databases. `erase()` and `redact()` destroy the keys in the app database before the log database's transaction commits, and a purge deletes the keys of purged entries there (`forgetKeys()`, a new adapter method), keeping a person's key while the outbox still mentions them. `health()` reports the problems of both databases. `KeyStore.destroy()` now returns the kids it destroyed, and adapter requests take `destroyKeys`, `forgetKeys` and `outbox` for this.

  `@auditeur/postgres`: `migrate()`, `MIGRATIONS` and `rolesSql()` take `storage: 'app' | 'log'` to create only that database's tables and grants, and record the side in `auditeur_meta`; the CLI takes `--storage app|log` on `generate` and `migrate`, and `--log-url` (or `AUDITEUR_LOG_DATABASE_URL`) on the privacy and retention commands. An adapter on one side of a split pair refuses what belongs to the other with an `AuditConfigError` that says which database it is and what to pass. `auditeur_purge_cleanup()` now returns `{ next, entries, subjects }` as `jsonb`.

- f134cb2: Write and privacy fixes found by a bug hunt. The first write no longer needs a second connection: the table check runs in your transaction, so a pool of one connection works (for example Cloudflare Workers with Hyperdrive), and a burst of first writes as large as the pool no longer freezes. Two transactions that create keys for new people in opposite order, or that mix key creation with inline sealing, no longer deadlock: key creation takes a lock for the tenant, which inline sealing takes too. `auditeur_create_partitions()` now works after a missed monthly run: it moves the entries of that month out of the default partition. A person erased while an older entry of theirs waits in the outbox is not put back in the email directory when it is copied. When two purge jobs overlap, the second writes no duplicate purge record. The cleanup after a purge, and the deletion of keys in the app database with split storage, wait for a write that is using a key, so a person who is written at that moment keeps their key. For this, `auditeur_writer` can update `destroyed_at` of `auditeur_keys` (no update of that column alone can pass the table's check constraint). Schema version 1 is changed in place (`0001-extras.sql` and the roles).

### Patch Changes

- 8f5d28c: An anchor whose credential can write but not read now gets its checkpoints: a failing `fetch` before `publish` counts as "copy unknown". The outbox warning in `health()` now says the oldest of the entries has waited over a minute, as only the oldest is known. `d` documents that it throws on `null` and `undefined`, and how to pick a sentence first.

  The split-storage error no longer names CLI options that the command does not have: the API error lists `database` and `storage.log`, and `seal`, `verify` and the privacy commands say which of `--url` and `--log-url` to change. `npx auditeur health` names the database it reached and, on the app database of split storage, shows the outbox instead of unsealed entries.

- f1f45a7: A coalescing window that was counted again after the delivery worker read it is no longer closed with a summary that is too low: the window stays, and the next run writes the summary with the full count. `audit.health()` now returns the table problems of the database instead of throwing when the tables are missing or damaged. While there are problems, it skips the checks that read the tables: `outbox` is `null`, and `anchors` and `streams` are empty.
- 8f5d28c: A description never says "null" or "undefined" for a value that was not given, such as `changes` on a denied role change: `d` throws for an `undefined` or `null` value, and the reader shows the plain sentence (`{actor} — {label} — {target}`) instead. An `extend()` gets that plain sentence as its `base` too. Erased and hidden values still read as "erased" and "hidden".

  A value whose key was destroyed always reads as `{ $redacted: 'erased' }`, never `null`, also in what `log()` returns for a repeated idempotency key and in `createTestAudit().entries()`.

  `startSealer()`, `startDelivery()` and `startForwarder()` keep the process alive until `stop()`, so a worker script that only starts a loop no longer exits at once. Stop the loop when your app shuts down.

  A CSV export's `# filter:` line writes an email the way the `audit_log.exported` entry does, as `email:` and the start of its keyed hash, not in clear.

  `FilterInput` types `created` as text (`'2026-03'`, `'>=2026-01-01'`) as well as ranges, as `normalizeFilter` accepts.

  `filterErrorText()`, `FILTER_ERROR_TEXTS` (the 12 languages) and `FilterErrorText` come from `auditeur/filter`, so apps on any framework can show why a filter is wrong. `@auditeur/svelte` uses these texts for each translation's `filterErrors` and re-exports `filterErrorText`.

  The config line `npx auditeur keys generate` prints compiles under strict TypeScript as pasted. Counts printed by the CLI, the evidence README and `health()` warnings use the singular for one ("1 checkpoint", "1 entry").

- f134cb2: `verify()` no longer reports problems that are not there. A purge that commits during the check is not reported as `event_missing`, and a checkpoint signed during the check is not reported as `chain_truncated`. An anchor that cannot be read is reported in `notes` ("could not be read, so it was not checked") and does not throw. `checkpoint_overdue` is judged by the sealer's `checkpoints` option, so an instance that has neither `checkpoints` nor `signing.current` does not check it and says so in `notes`; give a verifying instance the same `checkpoints` as the sealer. The CLI has `--checkpoint-every` and `--checkpoint-max-age` on `verify` for the same reason (without them, no overdue check), and `seal` has `--checkpoint-max-age`.
- Updated dependencies [f2eb3a6]
- Updated dependencies [f2eb3a6]
- Updated dependencies [8f5d28c]
- Updated dependencies [8f5d28c]
- Updated dependencies [f134cb2]
- Updated dependencies [8f5d28c]
- Updated dependencies [8f5d28c]
- Updated dependencies [de4cf5c]
- Updated dependencies [8f5d28c]
- Updated dependencies [f1f45a7]
- Updated dependencies [f1f45a7]
- Updated dependencies [f1f45a7]
- Updated dependencies [f1f45a7]
- Updated dependencies [f1f45a7]
- Updated dependencies [f134cb2]
- Updated dependencies [8f5d28c]
- Updated dependencies [f7106d5]
- Updated dependencies [8f5d28c]
- Updated dependencies [f2eb3a6]
- Updated dependencies [8f5d28c]
- Updated dependencies [8f5d28c]
- Updated dependencies [8f5d28c]
- Updated dependencies [8f5d28c]
- Updated dependencies [f134cb2]
- Updated dependencies [f134cb2]
  - auditeur@0.1.0-alpha.0
