# Coverage

Evidence is only as good as the write path: every sample is a query over what the app logged.
`coverage()` looks for what is missing.

```ts
const report = await audit.coverage({ days: 90 });
// { ok, findings: [{ level, check, message }], checkedAt, days }
```

| Check         | Finds                                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| `pack`        | the startup checks of your packs: events not registered, bad filters, alerts not set up                         |
| `not_written` | events with no entries in `days`: an **error** for an event a pack needs, else a warning                        |
| `retention`   | a tier that keeps a pack's events for less than the pack asks                                                   |
| `unmarked`    | with `tenantId`: fields of its newest entries that look like an email, an IP or a token, with no privacy marker |
| `sealing`     | entries waiting to be sealed for over a minute                                                                  |
| `anchors`     | an anchor more than an hour behind                                                                              |
| `streams`     | failing log streams                                                                                             |
| `tables`      | problems with the database tables                                                                               |
| `setup`       | what `health()` warns about, such as no signing key                                                             |

`ok` is `false` when any finding is an error.

Some events are rare, such as `incident.resolved` or `workspace.deleted`. Having none in 90 days
does not mean a call site is missing. List them in `rare` to make them warnings:

```ts
await audit.coverage({ rare: ['incident.resolved', 'incident.acknowledged', 'workspace.deleted'] });
```

Events Auditeur writes itself, such as `data.erased`, are never reported.

To find the actions written in `days`, coverage reads every recent entry. On Postgres that is a
scan of the events table, or of the recent months when it is partitioned: run it on a schedule,
not on every request.

## In CI

```bash
npx auditeur coverage --config ./audit.js --ci --rare incident.resolved,workspace.deleted
```

`--ci` exits with 1 when there is an error. With `--tenant`, which reads that tenant's newest
entries for unmarked fields, pass `--by` too: the read is a query by that name, so `authorize`
sees it and it is logged. Run it against a database your end-to-end tests have
just used: an event the tests no longer write is then a call site someone removed.

`--config` names a module that exports your instance as `default` or as `audit`. Use a `.js` or
`.mjs` file, or `.ts` where your Node version runs TypeScript.

## What it cannot see

`not_written` only notices an event that stopped being written everywhere. A new code path that
changes data and logs nothing is caught by the [unaudited-change detector](../postgres/unaudited-changes.md),
in development and tests.
