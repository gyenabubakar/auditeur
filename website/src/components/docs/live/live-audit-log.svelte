<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import * as AuditLog from '$registry/audit-log/index.js';
  import { acmeSource } from './acme-source';
  import type { Reader } from './acme-source';

  /** `readers`: show a switch to read the same log as Ada (admin), Jon (editor) or Sam (member). */
  let { readers = false }: { readers?: boolean } = $props();

  const READERS: { id: Reader; label: string }[] = [
    { id: 'ada', label: 'Ada, admin' },
    { id: 'jon', label: 'Jon, editor' },
    { id: 'sam', label: 'Sam, member' },
  ];

  let reader = $state<Reader>('ada');
  const source = $derived(acmeSource(reader));
  const phone = new MediaQuery('max-width: 639px');
</script>

<div class="live not-prose">
  {#if readers}
    <div class="readers" role="group" aria-label="Read the log as">
      <span aria-hidden="true">Read as</span>
      {#each READERS as option (option.id)}
        <button type="button" aria-pressed={reader === option.id} onclick={() => (reader = option.id)}>
          {option.label}
        </button>
      {/each}
    </div>
  {/if}

  {#key reader}
    <AuditLog.Root {source}>
      <AuditLog.Toolbar>
        <AuditLog.Filter />
        <AuditLog.Presets />
        <AuditLog.Export format="csv" />
      </AuditLog.Toolbar>

      {#key phone.current}
        <AuditLog.Table>
          {#if !phone.current}
            <AuditLog.Column field="occurredAt" />
            <AuditLog.Column field="actor" />
          {/if}
          <AuditLog.Column field="description" />
          <AuditLog.Column field="outcome" />
        </AuditLog.Table>
      {/key}

      <AuditLog.Detail />
      <AuditLog.Pagination />
    </AuditLog.Root>
  {/key}
</div>

<style>
  .live {
    font-size: 14px;
    text-align: left;
  }

  .readers {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.9rem;
    font-size: 12.5px;
    color: var(--muted-foreground);
  }

  .readers button {
    padding: 0.2rem 0.6rem;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--foreground);
    cursor: pointer;
  }

  .readers button[aria-pressed='true'] {
    border-color: var(--ch-e);
    color: var(--ch-e);
  }

  .readers button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
</style>
