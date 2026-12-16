<script lang="ts">
  import { AuditStreamsState, setAuditStreamsContext } from '@auditeur/svelte';
  import { en } from '@auditeur/svelte/translations';
  import type { AuditTranslation } from '@auditeur/svelte/translations';
  import type { AuditStreamsSource } from 'auditeur';
  import { onMount, untrack } from 'svelte';
  import type { Snippet } from 'svelte';
  import { setAuditStreamsView } from './context.js';

  interface Props {
    source: AuditStreamsSource;
    /** Used for dates. */
    locale?: string | undefined;
    /** The blocks' texts, such as `de` from `@auditeur/svelte/translations`. Defaults to `en`. */
    translation?: AuditTranslation;
    children?: Snippet;
  }

  let { source, locale, translation = en, children }: Props = $props();

  // One state per root, made from the first source: a new source needs a new root ({#key}).
  const streams = untrack(() => new AuditStreamsState(source));

  setAuditStreamsContext(streams);
  setAuditStreamsView({
    get locale() {
      return locale;
    },
    get translation() {
      return translation;
    },
  });

  onMount(() => {
    void streams.refresh();
  });
</script>

<section
  class="flex flex-col gap-4"
  dir={translation.direction ?? 'ltr'}
  aria-busy={streams.loading}
>
  {@render children?.()}
</section>
