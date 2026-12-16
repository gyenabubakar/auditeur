<script lang="ts">
  import { AuditLogState, setAuditLogContext } from '@auditeur/svelte';
  import { en } from '@auditeur/svelte/translations';
  import type { AuditTranslation } from '@auditeur/svelte/translations';
  import type { AuditSource, TargetView, UserView } from 'auditeur';
  import { onMount, untrack } from 'svelte';
  import type { Snippet } from 'svelte';
  import { setAuditLogView } from './context.js';

  interface Props {
    source: AuditSource;
    /** Passed to the source, which describes entries in it, and used for dates. */
    locale?: string | undefined;
    /**
     * Renders a person everywhere the blocks show one, such as a link to them: actors, the
     * people behind keys, agents and impersonation, and affected users. A person whose name
     * and email are both hidden or erased shows as Hidden instead.
     */
    user?: Snippet<[UserView]>;
    /**
     * Renders a target everywhere the blocks show one, such as a link to it. An erased target
     * always shows as Hidden instead.
     */
    target?: Snippet<[TargetView]>;
    /** The blocks' texts, such as `de` from `@auditeur/svelte/translations`. Defaults to `en`. */
    translation?: AuditTranslation;
    children?: Snippet;
  }

  let { source, locale, user, target, translation = en, children }: Props = $props();

  // One state per root, made from the first source: a new source needs a new root ({#key}).
  const log = untrack(() => new AuditLogState({ source, locale }));

  setAuditLogContext(log);
  setAuditLogView({
    get user() {
      return user;
    },
    get target() {
      return target;
    },
    get locale() {
      return locale;
    },
    get translation() {
      return translation;
    },
  });

  onMount(() => {
    // A block that loaded first, such as one syncing the filter from the URL, wins.
    if (!log.loaded && !log.loading) void log.refresh();
  });

  $effect(() => {
    void log.setLocale(locale);
  });
</script>

<section
  class="flex flex-col gap-3"
  dir={translation.direction ?? 'ltr'}
  aria-busy={log.loading}
>
  {@render children?.()}
</section>
