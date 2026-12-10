<script lang="ts">
  import type { AuditEntryDTO } from 'auditeur';
  import { onDestroy } from 'svelte';
  import type { Snippet } from 'svelte';
  import { getColumns } from './context.js';
  import type { Field } from './context.js';

  interface Props {
    field: Field;
    /** Renders the cell yourself, such as a link to the target. */
    cell?: Snippet<[AuditEntryDTO]>;
  }

  let { field, cell }: Props = $props();

  onDestroy(
    getColumns()({
      get field() {
        return field;
      },
      get cell() {
        return cell;
      },
    }),
  );
</script>
