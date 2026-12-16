# @auditeur/svelte

Headless Svelte 5 state for [Auditeur](https://auditeur.gyen.dev)'s audit log blocks: the log, the filter input and
stream management. It has no markup. Your app keeps the look; this package keeps the paging, filtering and export
logic.

Most apps get it through the shadcn-svelte blocks, which install it for you:

```bash
npx shadcn-svelte@1.8.2 add https://auditeur.gyen.dev/r/svelte/audit-log.json
```

To build your own markup on the same state:

```svelte
<script lang="ts">
  import { AuditLogRows, AuditLogState } from '@auditeur/svelte';
  import type { AuditSource } from 'auditeur';
  import { onMount, untrack } from 'svelte';

  let { source }: { source: AuditSource } = $props();

  const log = new AuditLogState({ source: untrack(() => source) });
  const rows = new AuditLogRows(log);

  onMount(() => log.refresh());
</script>
```

- `@auditeur/svelte`: `AuditLogState`, `AuditLogRows`, `AuditStreamsState`, `FilterInputState` and their contexts.
- `@auditeur/svelte/kit`: SvelteKit helpers, such as `syncFilterWithUrl`.
- `@auditeur/svelte/translations`: the blocks' text in 12 languages.

## Docs

- [UI](https://auditeur.gyen.dev/docs/ui/)
- [Add an audit log page to SvelteKit](https://auditeur.gyen.dev/docs/ui/sveltekit/)

## License

MIT
