<script lang="ts">
  import { FilterInputState } from '@auditeur/svelte';
  import { onDestroy } from 'svelte';
  import FilterField from '../audit-shared/filter-field.svelte';
  import { getCreateForm } from './context.js';
  import { useText } from './text.js';

  const form = getCreateForm();
  const text = useText();
  const input = new FilterInputState();

  onDestroy(form.addFilter(input));
</script>

<FilterField
  {input}
  error={form.filterError}
  label={text.create.filter}
  placeholder={text.create.filterPlaceholder}
/>
