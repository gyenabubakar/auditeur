# Evidence

```ts
const evidence = await audit.evidence({
  tenantId: 'acme',
  pack: 'soc2',
  control: 'CC6.3',
  period: '2026-03',
});
// evidence.results: [{ question, filter, count, entries }]
```

Each question of the control is run over the period: `count` is every matching entry, and
`entries` the newest ones (`sample`, 100 by default, 0 to leave them out). The answer also holds
the control's text and limits, who made it and when, and the newest signed checkpoint.

`period` is one closed range, as in a `created:` filter: `2026-03`, `2026`, or
`2026-01-01..2026-04-01`.

## Nothing is backfilled

`loggingStartedAt` is when Auditeur's tables were made. If the period starts before it,
`startsBeforeLogging` is `true`, and the counts cover only part of the period. Say so to the
auditor; do not read a low count as "nothing happened".

## Reads are checked and logged

Evidence goes through `authorize`, with the operation `evidence`, like any read: personal data is
decrypted or masked as it allows. Each call writes an `audit_log.evidence_generated` entry with
the pack, control, period and counts.

## A folder for the auditor

```ts
import { writeFile } from 'node:fs/promises';

for await (const file of audit.evidenceExport({
  tenantId,
  pack: 'soc2',
  control: 'CC6.3',
  period: '2026-03',
})) {
  await writeFile(`evidence/${file.path}`, file.content);
}
```

The folder holds:

- `README.md`: the control, what it asks, the answers with their counts and filters, and where
  the log stops;
- one CSV per question, with every matching entry (as `export()` writes them);
- `bundle.ndjson`: the sealed entries from the first to the last one of the period, up to the
  next signed checkpoint,
  so the auditor can check with `npx auditeur verify --bundle` that nothing was changed.

From the command line, with a module that exports your instance:

```bash
npx auditeur evidence --config ./audit.js --tenant acme --pack soc2 --control CC6.3 --period 2026-03 --by "sam (security)" --out ./evidence
```
