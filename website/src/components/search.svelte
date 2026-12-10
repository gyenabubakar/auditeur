<script lang="ts">
  import MagnifyingGlassIcon from '~icons/ph/magnifying-glass-duotone';
  import type { ComponentProps } from 'svelte';
  import type SearchDialog from './search-dialog.svelte';

  let { chapters }: { chapters: ComponentProps<typeof SearchDialog>['chapters'] } = $props();

  let open = $state(false);
  // The shortcut works with Ctrl on every system (onkeydown); only Apple keyboards say ⌘.
  let shortcut = $state('⌘K');
  // The dialog and its command menu load on first open, not with every page.
  let dialog = $state<Promise<typeof import('./search-dialog.svelte')>>();

  $effect(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform ??
      navigator.platform;
    if (!/mac|iphone|ipad/i.test(platform)) shortcut = 'Ctrl K';
  });

  function load() {
    // A failed download (offline, or a deploy replaced the file) is cleared so the next try fetches again.
    dialog ??= import('./search-dialog.svelte').catch((error) => {
      dialog = undefined;
      open = false;
      throw error;
    });
  }

  function show() {
    load();
    open = true;
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (open) open = false;
      else show();
    }
  }
</script>

<svelte:window {onkeydown} />

<button
  type="button"
  onclick={show}
  onpointerenter={load}
  class="flex size-8 items-center justify-center gap-2 rounded-md border bg-muted/40 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:w-56 sm:justify-start sm:px-2.5"
>
  <MagnifyingGlassIcon class="size-3.75" />
  <span class="sr-only flex-1 text-left sm:not-sr-only">Search…</span>
  <kbd
    class="hidden h-5 items-center rounded-sm border bg-background px-1.5 font-sans text-[11px] leading-none font-medium text-foreground/75 sm:inline-flex"
    >{shortcut}</kbd
  >
</button>

{#if dialog}
  {#await dialog then { default: Dialog }}
    <Dialog {chapters} bind:open />
  {/await}
{/if}
