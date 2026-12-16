<script lang="ts">
  import { getAuditLogContext } from '@auditeur/svelte';
  import type { Preset } from 'auditeur';
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { getAuditLogView, setLocalPresets } from './context.js';
  import { useText } from './text.js';
  import { Registry } from '../audit-shared/registry.svelte.js';

  /** `Preset` children add questions to the source's. */
  let { children }: { children?: Snippet } = $props();

  const log = getAuditLogContext();
  const text = useText();
  const view = getAuditLogView();
  const local = new Registry<Preset>();
  const presets = $derived([...local.items, ...log.presets]);
  let open = $state(false);

  setLocalPresets(local.add);

  onMount(() => {
    log.loadPresets().catch(() => {});
  });

  function apply(preset: Preset): void {
    open = false;
    void log.applyPreset(preset);
  }
</script>

{@render children?.()}

{#if presets.length > 0}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button variant="outline" {...props}>{text.presets.button}</Button>
      {/snippet}
    </Popover.Trigger>
    <!-- Portalled out of the root, so it takes the direction again. -->
    <Popover.Content align="start" dir={view.translation.direction ?? 'ltr'} class="w-96 p-1">
      <ul aria-label={text.presets.list} class="flex max-h-96 flex-col overflow-auto">
        {#each presets as preset (preset)}
          <li>
            <button
              type="button"
              class="hover:bg-accent focus-visible:bg-accent flex w-full flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-start text-sm outline-none"
              onclick={() => apply(preset)}
            >
              <span>{preset.question}</span>
              <code class="text-muted-foreground text-xs" dir="ltr">{preset.filter}</code>
            </button>
          </li>
        {/each}
      </ul>
    </Popover.Content>
  </Popover.Root>
{/if}
