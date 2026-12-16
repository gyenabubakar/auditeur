<script lang="ts">
  import type { AuditSource } from 'auditeur';
  import * as AuditLog from '#lib/components/audit-log/index.js';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import * as Card from '#lib/components/ui/card/index.js';
  import { auditPresets, readAudit } from './audit.remote.ts';
  import SyncFilter from './sync-filter.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const source: AuditSource = {
    query: (input) => readAudit(input),
    presets: (input) => auditPresets(input),
    export: async (input) => {
      const response = await fetch('/audit/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });

      if (!response.ok || response.body === null) {
        throw new Error(`The export failed (${response.status})`);
      }

      return response.body;
    },
  };
</script>

<svelte:head><title>Audit log · Acme</title></svelte:head>

<div class="flex flex-col gap-6">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div class="flex flex-col gap-1">
      <h1 class="text-2xl font-semibold">Audit log</h1>
      <p class="text-muted-foreground text-sm">
        Everything members did in Acme. Click an entry for its details. Editors see it with
        personal data hidden.
      </p>
    </div>
    {#if data.canRead}
    <div class="flex flex-wrap items-center gap-2 text-sm">
      {#if data.verified.ok && data.verified.notes.length > 0}
        <details class="max-w-md">
          <summary class="cursor-pointer">
            <Badge variant="outline">
              Chain checked, not fully verified: {data.verified.notes.length}
              {data.verified.notes.length === 1 ? 'note' : 'notes'}
            </Badge>
          </summary>
          <ul class="text-muted-foreground mt-2 list-disc ps-5">
            {#each data.verified.notes as note, index (index)}
              <li>{note}</li>
            {/each}
          </ul>
        </details>
      {:else if data.verified.ok}
        <Badge variant="secondary">
          Chain verified: {data.verified.checked} entries, {data.verified.checkpoints} signed checkpoints
        </Badge>
      {:else}
        <Badge variant="destructive">Chain not verified: {data.verified.problems.join(', ')}</Badge>
      {/if}
      {#if data.pending > 0}
        <Badge variant="outline">{data.pending} waiting to be sealed</Badge>
      {/if}
    </div>
    {/if}
  </header>

  {#if !data.canRead}
    <Card.Root>
      <Card.Content class="text-muted-foreground text-sm">
        Only admins and editors read the audit log.
      </Card.Content>
    </Card.Root>
  {:else}
  <AuditLog.Root {source}>
    <SyncFilter />
    <AuditLog.Toolbar>
      <AuditLog.Filter />
      <AuditLog.Presets />
      <AuditLog.Export format="csv" />
    </AuditLog.Toolbar>
    <AuditLog.Table>
      <AuditLog.Column field="occurredAt" />
      <AuditLog.Column field="actor" />
      <AuditLog.Column field="description" />
      <AuditLog.Column field="outcome" />
    </AuditLog.Table>
    <AuditLog.Detail />
    <AuditLog.Pagination />
  </AuditLog.Root>
  {/if}
</div>
