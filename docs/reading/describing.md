# Descriptions, versions and exports

## Descriptions

```ts
import { d, defineEvent } from 'auditeur';

export const MemberRoleUpdated = defineEvent('member.role_updated', {
  ...,
  label: { en: 'Role changed', de: 'Rolle geändert' },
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
- A `value` part is always JSON: a `Date` becomes its ISO string, a `bigint` a string, and
  `undefined` `null`. So a description goes into an export or to a browser as it is.
- It is made from what the reader may see: a masked value shows as "hidden", and a person whose
  data was erased as "erased user".
- `secret()` fields are not in its input. Using one does not compile.
- The locale is `query({ locale })`. Case does not matter. A locale such as `de-AT` falls back
  to its language (`de`), and a language such as `pt` to a locale of it (`pt-BR`). Then comes
  `en`, then a plain "actor — label — target" sentence (the action code when there is no
  label either), so every entry has a description.

Every entry read also has a `label`: the event's short name, such as "Role changed", for a
column or a title. It falls back the same way, and last to a name made from the action
(`member.role_updated` reads "Member role updated"). Every event in the catalog has labels in
the same languages as its descriptions.

## Versions

When an event's payload changes shape, bump its `version` and say how an older entry becomes the
new shape:

```ts
import { defineEvent } from 'auditeur';
import { z } from 'zod';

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
comment lines (the filter, the time, who exported it), has stable column names, and `label`
and `description` columns. A value a spreadsheet would run as a formula starts with `'`. Exports pass
through `authorize` like queries, and each one writes an `audit_log.exported` entry.

For a `Response` body, `exportStream()` gives the same lines as UTF-8 bytes. A stream is read
after the request handler returns, when an async context is gone, so take the reader from
`bind()`:

```ts
export async function POST({ request, locals }) {
  // Check it first with ExportInput from auditeur/schemas: see browser.md.
  const input = await request.json();
  const stream = await audit
    .bind({ tenantId: locals.orgId, actor: locals.actor })
    .exportStream({ ...input, tenantId: locals.orgId });

  return new Response(stream, { headers: { 'content-type': 'text/csv' } });
}
```

`exportStream()` runs `authorize` and checks the tenant and the filter before it resolves. A
refused export throws `AuditPermissionError` and a bad filter `AuditValidationError` there,
before any response is sent, so the handler can answer 403 or 400.

`bind(context)` returns `query`, `export` and `exportStream` as well as the write methods. Each
read method takes its reader when it is called, from the bound context or else the current one.
If the client goes away, the stream is cancelled: the read stops, and its `audit_log.exported`
entry says `complete: false`, with the number of entries read.

`export()` is for people to read. To prove the log was not changed, use
[bundles](../integrity/verify.md#bundles-proof-for-someone-who-does-not-trust-you).
