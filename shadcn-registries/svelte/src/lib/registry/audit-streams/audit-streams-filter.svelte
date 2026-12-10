<script lang="ts">
  import { filterErrorText, FilterInputState } from '@auditeur/svelte';
  import { onDestroy } from 'svelte';
  import FilterField from '../audit-shared/filter-field.svelte';
  import { getAuditStreamsView, getCreateForm } from './context.js';
  import { useText } from './text.js';

  const form = getCreateForm();
  const view = getAuditStreamsView();
  const text = useText();
  const input = new FilterInputState();
  const error = $derived(
    form.filterError && filterErrorText(form.filterError.problem, view.translation.filterErrors),
  );

  onDestroy(form.addFilter(input));
</script>

<FilterField
  {input}
  {error}
  label={text.create.filter}
  placeholder={text.create.filterPlaceholder}
/>
