<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { getCreateForm } from './context.js';

  /** A destination type the form offers: a key of `destinations` in destinations.ts. */
  let { type }: { type: string } = $props();

  // Read once: a different type is a different child.
  onDestroy(getCreateForm().addDestination(untrack(() => type)));
</script>
