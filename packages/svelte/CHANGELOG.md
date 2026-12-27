# @auditeur/svelte

## 0.1.0-alpha.2

### Patch Changes

- b7badb3: The README now shows on each package's npm page. No code changed.
- Updated dependencies [b7badb3]
  - auditeur@0.1.0-alpha.4

## 0.1.0-alpha.1

### Patch Changes

- 98d6aac: New descriptions and keywords on npm, so the packages are easier to find. No code changed.
- Updated dependencies [abd47d7]
- Updated dependencies [98d6aac]
- Updated dependencies [6cc92e4]
  - auditeur@0.1.0-alpha.3

## 0.1.0-alpha.0

### Minor Changes

- f1f45a7: Fixes in the stream and audit log blocks. `AuditStreamsState.busy` is now a list of the IDs of the streams an action is running on (it was one ID or `null`), so finishing one action no longer frees the buttons of another stream. The stream status block no longer says every stream is delivering when streams are paused; the new `health.paused` text in `AuditTranslation` says so. Pressing Enter in the filter of the create form now submits it, and its filter error goes away once the filter is edited. An erased target shows as Hidden, and your `target` snippet is not called for it, like `user` for an erased person.
- 8f5d28c: A description never says "null" or "undefined" for a value that was not given, such as `changes` on a denied role change: `d` throws for an `undefined` or `null` value, and the reader shows the plain sentence (`{actor} — {label} — {target}`) instead. An `extend()` gets that plain sentence as its `base` too. Erased and hidden values still read as "erased" and "hidden".

  A value whose key was destroyed always reads as `{ $redacted: 'erased' }`, never `null`, also in what `log()` returns for a repeated idempotency key and in `createTestAudit().entries()`.

  `startSealer()`, `startDelivery()` and `startForwarder()` keep the process alive until `stop()`, so a worker script that only starts a loop no longer exits at once. Stop the loop when your app shuts down.

  A CSV export's `# filter:` line writes an email the way the `audit_log.exported` entry does, as `email:` and the start of its keyed hash, not in clear.

  `FilterInput` types `created` as text (`'2026-03'`, `'>=2026-01-01'`) as well as ranges, as `normalizeFilter` accepts.

  `filterErrorText()`, `FILTER_ERROR_TEXTS` (the 12 languages) and `FilterErrorText` come from `auditeur/filter`, so apps on any framework can show why a filter is wrong. `@auditeur/svelte` uses these texts for each translation's `filterErrors` and re-exports `filterErrorText`.

  The config line `npx auditeur keys generate` prints compiles under strict TypeScript as pasted. Counts printed by the CLI, the evidence README and `health()` warnings use the singular for one ("1 checkpoint", "1 entry").

### Patch Changes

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
