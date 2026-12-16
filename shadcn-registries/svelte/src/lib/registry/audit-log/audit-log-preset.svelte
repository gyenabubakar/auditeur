<script lang="ts">
  import { onDestroy } from 'svelte';
  import { getLocalPresets } from './context.js';

  interface Props {
    /** The question, as a person asks it. */
    question: string;
    /** The filter that answers it, such as `outcome:denied`. */
    filter: string;
  }

  let { question, filter }: Props = $props();

  onDestroy(
    getLocalPresets()({
      get question() {
        return question;
      },
      get filter() {
        return filter;
      },
    }),
  );
</script>
