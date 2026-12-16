<script lang="ts">
  import type { AuditEntryDTO } from 'auditeur';
  import { onDestroy } from 'svelte';
  import type { Snippet } from 'svelte';
  import { getColumns } from './context.js';
  import type { Field } from './context.js';

  /** A built-in field, or a column of your own: a header and a cell. */
  type Props = {
    /** The column's width, such as `8rem` or `10%`. Columns without one share what is left. */
    width?: string;
  } & (
    | {
        field: Field;
        /** Replaces the field's header. */
        header?: string;
        /** Renders the cell yourself, such as a link to the target. */
        cell?: Snippet<[AuditEntryDTO]>;
      }
    | { field?: undefined; header: string; cell: Snippet<[AuditEntryDTO]> }
  );

  let { field, header, width, cell }: Props = $props();

  onDestroy(
    getColumns()({
      get field() {
        return field;
      },
      get header() {
        return header;
      },
      get width() {
        return width;
      },
      get cell() {
        return cell;
      },
    }),
  );
</script>
