<script lang="ts">
  import { cn } from '$lib/utils';

  let { name }: { name: string } = $props();
  let count = $state(0);
</script>

<main class={cn('p-4', 'p-2')}>
  <h1>Hello {name}</h1>
  <button type="button" onclick={() => (count += 1)}>Clicked {count}</button>
</main>
