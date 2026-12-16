---
'auditeur': minor
'@auditeur/postgres': patch
'@auditeur/svelte': minor
---

A description never says "null" or "undefined" for a value that was not given, such as `changes` on a denied role change: `d` throws for an `undefined` or `null` value, and the reader shows the plain sentence (`{actor} — {label} — {target}`) instead. An `extend()` gets that plain sentence as its `base` too. Erased and hidden values still read as "erased" and "hidden".

A value whose key was destroyed always reads as `{ $redacted: 'erased' }`, never `null`, also in what `log()` returns for a repeated idempotency key and in `createTestAudit().entries()`.

`startSealer()`, `startDelivery()` and `startForwarder()` keep the process alive until `stop()`, so a worker script that only starts a loop no longer exits at once. Stop the loop when your app shuts down.

A CSV export's `# filter:` line writes an email the way the `audit_log.exported` entry does, as `email:` and the start of its keyed hash, not in clear.

`FilterInput` types `created` as text (`'2026-03'`, `'>=2026-01-01'`) as well as ranges, as `normalizeFilter` accepts.

`filterErrorText()`, `FILTER_ERROR_TEXTS` (the 12 languages) and `FilterErrorText` come from `auditeur/filter`, so apps on any framework can show why a filter is wrong. `@auditeur/svelte` uses these texts for each translation's `filterErrors` and re-exports `filterErrorText`.

The config line `npx auditeur keys generate` prints compiles under strict TypeScript as pasted. Counts printed by the CLI, the evidence README and `health()` warnings use the singular for one ("1 checkpoint", "1 entry").
