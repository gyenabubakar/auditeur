# Descriptions, versions and exports

## Descriptions

```ts
import { d, defineEvent } from 'auditeur';

export const MemberRoleUpdated = defineEvent('member.role_updated', {
  ...,
  describe: {
    en: (e) => d`${e.actor} changed ${e.affectedUser}'s role to ${e.changes?.after?.role}`,
    de: (e) => d`${e.actor} hat die Rolle von ${e.affectedUser} auf ${e.changes?.after?.role} geändert`,
  },
});
```

Every entry read has a `description`. It is made when the entry is read, never stored: a
stored sentence would copy personal data out of the encrypted fields, where erasure cannot
reach it.

- `d` keeps each value as a part (`actor`, `user`, `target`, `value`, `redacted`, `text`), so a
  UI can render the actor as a link. `toText(description)` gives plain text.
- It is made from what the reader may see: a masked value shows as "hidden", and a person whose
  data was erased as "erased user".
- `secret()` fields are not in its input. Using one does not compile.
- The locale is `query({ locale })`. It falls back to `en`, then to a plain
  "actor — action — target" sentence, so every entry has a description.

## Versions

When an event's payload changes shape, bump its `version` and say how an older entry becomes the
new shape:

```ts
defineEvent('workspace.renamed', {
  version: 2,
  changes: z.object({ title: z.string() }),
  upcast: {
    1: (old) => ({ ...old, changes: renameField(old.changes, 'name', 'title') }),
  },
});
```

Stored entries never change: their hash chain depends on every byte. The upcast runs on each
read, one version at a time, and `eventVersion` in the view is the version it was brought to.

An upcast sees what the reader sees: a value the reader may not see is a `Redacted` object, not
the value. Handle it, or the upcast throws: an upcast that throws leaves the entry at the version
it had reached, so a read never fails because of one old entry.

## Exports

```ts
for await (const chunk of audit.export({ filter: 'created:2026-03', format: 'csv' })) {
  response.write(chunk);
}
```

`csv` or `ndjson`, streamed: the export never holds all entries at once. The CSV starts with
comment lines (the filter, the time, who exported it), has stable column names, and a
`description` column. A value a spreadsheet would run as a formula starts with `'`. Exports pass
through `authorize` like queries, and each one writes an `audit_log.exported` entry.

`export()` is for people to read. To prove the log was not changed, use
[bundles](../integrity/verify.md#bundles-proof-for-someone-who-does-not-trust-you).
