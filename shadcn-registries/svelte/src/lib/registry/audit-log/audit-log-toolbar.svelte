<script lang="ts">
  import type { Snippet } from 'svelte';

  let { children }: { children?: Snippet } = $props();
</script>

<div class="flex flex-wrap items-start gap-2">
  {@render children?.()}
</div>
