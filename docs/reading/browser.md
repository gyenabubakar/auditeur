# Reading from a browser

Core has no HTTP handlers: your server reads the log with `audit.query()` and sends the result
to the browser however it likes. These pieces make that safe and simple.

## Entries as JSON

`toDTO(entry)` and `toDTOPage(page)` turn what `query()` returns into plain JSON, ready to send:

```ts
import { toDTOPage } from 'auditeur';

const page = await audit.query({ tenantId, filter, limit: 50 });

return toDTOPage(page); // { entries: AuditEntryDTO[], nextCursor }
```

A view is already JSON in almost every case (description values always are). `toDTO` also
covers a value an upcast put in that JSON cannot hold: a `Date` becomes its ISO string and a
`bigint` a string. Hidden and erased values stay `{ $redacted: … }`, so the browser can still
tell "hidden from you" and "erased" from "empty".

## Checking the input

`auditeur/schemas` holds [Standard Schema](https://standardschema.dev) validators for what a
browser sends, so the server checks it with the same rules core uses. Any library that reads
Standard Schema accepts them, such as SvelteKit remote functions:

```ts
import { toDTOPage } from 'auditeur';
import { QueryInput } from 'auditeur/schemas';
import { getRequestEvent, query } from '$app/server';

export const queryAudit = query(QueryInput, async (input) => {
  const { locals } = getRequestEvent();
  const reader = { tenantId: locals.orgId, actor: locals.actor };

  return toDTOPage(await audit.bind(reader).query({ ...input, tenantId: reader.tenantId }));
});
```

| Schema              | Accepts                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `QueryInput`        | `{ filter?, cursor?, limit?, locale? }`                          |
| `ExportInput`       | `{ filter?, format: 'csv' \| 'ndjson', locale? }`                |
| `CreateStreamInput` | `{ destination: { type, config }, filter?, pii?, from? }`        |
| `UpdateStreamInput` | `{ id, destination?, filter?, pii? }`; `filter: null` removes it |
| `StreamIdInput`     | `{ id }`                                                         |

`filter` may be a filter string or a `FilterAst`; the output always has a checked `FilterAst`.
An unknown key is an error, so a typo is not silently ignored. Never take `tenantId` from the
browser: take it from the session, as above. `authorize` still decides what the reader may see.

A stream's `destination` is data, `{ type, config }`. Turn it into a destination on the server
with `destinationFromSpec()` from `auditeur/destinations`, or with your own types.

## The filter language in the browser

`auditeur/filter` is the filter parser alone, with no other code, so a browser can parse and
check a filter as the server will: `parseFilter`, `formatFilter`, `normalizeFilter`, the
`filter()` builder, and for autocomplete `FILTER_KEYS` (every key) and `FILTER_VALUES` (the
values of `actor_type`, `outcome` and `sealed`). Filter text that does not parse throws
`AuditFilterError`, a kind of `AuditValidationError`. Its `message` is in English, for logs.
Its `problem` holds a code and the values, such as `{ code: 'badValue', key: 'country',
value: 'ghana' }`, so a UI can say it in the reader's language: `filterErrorText(problem,
translation.filterErrors)` from `@auditeur/svelte` does that in all twelve languages.

## Sources for a UI

`AuditSource` and `AuditStreamsSource` (types from `auditeur` and `auditeur/schemas`) describe
what an audit-log screen needs from the server, as plain async functions: `query`, and
optionally `export` and `presets`; and for streams `list`, `create`, `update`, `pause`,
`resume`, `remove` and `test`. How you fulfil them (remote functions, `fetch`, tRPC) is up to
you. [Add an audit log page to SvelteKit](./sveltekit-audit-page.md) shows both ways, with the
shadcn-svelte blocks that read through these sources.

`presetsOf(pack, locale)` turns a [compliance pack](../compliance/packs.md)'s evidence
questions into presets: `{ question, filter, control }`, each filter once. The built-in packs
have their questions in the same twelve languages as the blocks; `presets` gets the reader's
`locale`, and a language a pack lacks falls back as event labels do, then to English.
