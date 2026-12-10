# Add an audit log page to SvelteKit

The audit log blocks are shadcn-svelte components: `shadcn-svelte add` copies their source into
your app, and you change them as you like. They need Svelte 5, Tailwind 4 and shadcn-svelte.
The state behind them is in `@auditeur/svelte`, which the blocks install.

This page builds a log page with a filter, the questions of your compliance packs, a CSV export,
the entry details, and loading more entries on scroll. `examples/sveltekit` in this repository
is a full app built this way, with tests.

## Install the blocks

In an app set up with `shadcn-svelte init`:

```bash
npx shadcn-svelte@1.8.2 add https://auditeur.dev/r/audit-log.json
```

The blocks go to your `components` alias (`$lib/components/audit-log/`, and the shared parts in
`audit-shared/`), and the shadcn-svelte parts they use to your `ui` alias. Imports are written
with your app's aliases, so `#lib` or another `ui` folder works. `audit-streams.json` adds the
log streams blocks, for letting your customers send their log to their own tools.

## The source

The blocks read through an `AuditSource`: plain async functions, so the server side is up to
you. Two ways follow. In both, the reader comes from the session, never from the browser, so
every read is logged as theirs and [`authorize`](./querying.md#who-may-read-what) decides what
they see: without one, everyone who reaches these routes reads everything, personal data
included. See [Reading from a browser](./browser.md) for the input schemas.

### With remote functions

Remote functions are still experimental in SvelteKit 3. Turn them on in `vite.config.ts`:

```ts
sveltekit({ experimental: { remoteFunctions: true } });
```

Then, next to your page:

```ts
// src/routes/audit/audit.remote.ts
import { error } from '@sveltejs/kit';
import { presetsOf, toDTOPage } from 'auditeur';
import { soc2 } from 'auditeur/packs/soc2';
import { QueryInput } from 'auditeur/schemas';
import { command, getRequestEvent, query } from '$app/server';
import { audit } from '$lib/server/audit';

function reader() {
  const { user } = getRequestEvent().locals;

  if (!user) error(401, 'Sign in first');

  return { tenantId: user.orgId, actor: { type: 'user' as const, user } };
}

export const readAudit = command(QueryInput, async (input) =>
  toDTOPage(await audit.bind(reader()).query(input)),
);

export const auditPresets = query(() => {
  reader();

  return presetsOf(soc2);
});
```

`readAudit` is a `command`, not a `query`: a remote query answers the same input again from
its cache, so "Try again" after an error, and reading the newest entries again, would not reach
the server.

The export is a stream, and a remote function sends its whole result at once, so the export
is an endpoint:

```ts
// src/routes/audit/export/+server.ts
import { error } from '@sveltejs/kit';
import { ExportInput } from 'auditeur/schemas';
import { audit } from '$lib/server/audit';

export async function POST({ request, locals }) {
  if (!locals.user) error(401, 'Sign in first');

  const result = await ExportInput['~standard'].validate(await request.json());

  if (result.issues) error(400, result.issues[0]?.message ?? 'This export is not valid');

  const reader = {
    tenantId: locals.user.orgId,
    actor: { type: 'user' as const, user: locals.user },
  };
  const stream = await audit.bind(reader).exportStream(result.value);
  const type = result.value.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson';

  return new Response(stream, { headers: { 'content-type': type } });
}
```

Use `bind()` here, not `audit.context.run()`: the stream is read after the handler returns.

### With endpoints and fetch

Without remote functions, `query` is one more endpoint, the same as the export:

```ts
// src/routes/audit/query/+server.ts
import { error, json } from '@sveltejs/kit';
import { toDTOPage } from 'auditeur';
import { QueryInput } from 'auditeur/schemas';
import { audit } from '$lib/server/audit';

export async function POST({ request, locals }) {
  if (!locals.user) error(401, 'Sign in first');

  const result = await QueryInput['~standard'].validate(await request.json());

  if (result.issues) error(400, result.issues[0]?.message ?? 'This query is not valid');

  const reader = {
    tenantId: locals.user.orgId,
    actor: { type: 'user' as const, user: locals.user },
  };

  return json(toDTOPage(await audit.bind(reader).query(result.value)));
}
```

And the source posts to it:

```ts
query: async (input) => {
  const response = await fetch('/audit/query', { method: 'POST', body: JSON.stringify(input) });

  if (!response.ok) throw new Error(`The audit log could not load (${response.status})`);

  return response.json();
},
```

## The page

```svelte
<!-- src/routes/audit/+page.svelte -->
<script lang="ts">
  import type { AuditSource } from 'auditeur';
  import * as AuditLog from '$lib/components/audit-log/index.js';
  import { auditPresets, readAudit } from './audit.remote';

  const source: AuditSource = {
    query: (input) => readAudit(input),
    presets: () => auditPresets(),
    export: async (input) => {
      const response = await fetch('/audit/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });

      if (!response.ok || !response.body) throw new Error(`The export failed (${response.status})`);

      return response.body;
    },
  };
</script>

<AuditLog.Root {source}>
  <AuditLog.Toolbar>
    <AuditLog.Filter />
    <AuditLog.Presets />
    <AuditLog.Export format="csv" />
  </AuditLog.Toolbar>
  <AuditLog.Table>
    <AuditLog.Column field="occurredAt" />
    <AuditLog.Column field="actor" />
    <AuditLog.Column field="description" />
    <AuditLog.Column field="outcome" />
  </AuditLog.Table>
  <AuditLog.Detail />
  <AuditLog.Pagination />
</AuditLog.Root>
```

Leave out a block you don't want: without `Presets` there is no questions menu, and without
`source.export` there is no export to offer. The table loads the next page as the reader
scrolls near the end, and only draws the rows on screen, so a long log stays fast. It scrolls
with the page, not in a box of its own.

Add this to your stylesheet, so the page does not move sideways when the scrollbar appears as
entries load:

```css
html {
  scrollbar-gutter: stable;
}
```

### The filter in the address

`syncFilterWithUrl()` from `@auditeur/svelte/kit` keeps the filter in the query string, so a
question can be shared as a link, and back and forward move between filters. Call it in a
component inside `AuditLog.Root`:

```svelte
<!-- sync-filter.svelte -->
<script lang="ts">
  import { syncFilterWithUrl } from '@auditeur/svelte/kit';

  syncFilterWithUrl();
</script>
```

```svelte
<AuditLog.Root {source}>
  <SyncFilter />
  ...
</AuditLog.Root>
```

### Links to people and targets

`user` and `target` snippets on the root render a person or a target everywhere the blocks show
one, such as a link to your own page for them. A person whose name and email are both hidden from
the reader is shown as hidden, without the snippet. Either may still be hidden alone:
`userLabel()` from the block's `format.ts` gives the first one the reader may see, else the id.

```svelte
<script lang="ts">
  import { userLabel } from '$lib/components/audit-log/format.js';
</script>

<AuditLog.Root {source}>
  {#snippet user(view)}
    <a href="/members/{view.id}">{userLabel(view)}</a>
  {/snippet}
  ...
</AuditLog.Root>
```

## Languages

The blocks' texts are in English, German and French. Pass a translation and a locale to the
root. The locale goes to your source too, which describes the entries in it, and formats dates:

```svelte
<script lang="ts">
  import { de } from '@auditeur/svelte/translations';
</script>

<AuditLog.Root {source} translation={de} locale="de">
```

For another language, write an `AuditTranslation` (the type from
`@auditeur/svelte/translations`); TypeScript lists every text it needs. Entry descriptions come
from each event's `describe`, so give your events the same languages.
