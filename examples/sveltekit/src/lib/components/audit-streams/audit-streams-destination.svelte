<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { getCreateForm } from './context.js';
  import type { DestinationType } from './destinations.js';

  /** A destination type the form offers: a key of `destinations` in destinations.ts. */
  let { type }: { type: DestinationType } = $props();

  // Read once: a different type is a different child.
  onDestroy(getCreateForm().addDestination(untrack(() => type)));
</script>
