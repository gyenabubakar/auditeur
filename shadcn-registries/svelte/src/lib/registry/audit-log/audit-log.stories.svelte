<script module lang="ts">
  import { de, fr } from '@auditeur/svelte/translations';
  import { defineMeta } from '@storybook/svelte-vite';
  import AuditLogPage from '$lib/_test/audit-log-page.svelte';
  import { fixtureSource, longSource, stateSources } from '$lib/_test/fixture-source.js';
  import * as AuditLog from './index.js';

  const { Story } = defineMeta({ title: 'Audit log' });
</script>

<Story name="Page">
  {#await fixtureSource() then source}
    <AuditLogPage {source} />
  {/await}
</Story>

<Story name="Page in German">
  {#await fixtureSource() then source}
    <AuditLogPage {source} locale="de" translation={de} />
  {/await}
</Story>

<Story name="Page in French">
  {#await fixtureSource() then source}
    <AuditLogPage {source} locale="fr" translation={fr} />
  {/await}
</Story>

<Story name="Long list of 10,000 rows">
  {#await longSource(10_000) then source}
    <AuditLogPage {source} />
  {/await}
</Story>

<Story name="Loading">
  <AuditLogPage source={stateSources.loading} />
</Story>

<Story name="Empty">
  <AuditLogPage source={stateSources.empty} />
</Story>

<Story name="Error">
  <AuditLogPage source={stateSources.failing} />
</Story>

<Story name="Filter and presets">
  {#await fixtureSource() then source}
    <AuditLog.Root {source}>
      <AuditLog.Toolbar>
        <AuditLog.Filter />
        <AuditLog.Presets />
      </AuditLog.Toolbar>
      <AuditLog.Pagination />
    </AuditLog.Root>
  {/await}
</Story>

<Story name="Links for people and targets">
  {#await fixtureSource() then source}
    <AuditLog.Root {source}>
      {#snippet actor(actor)}
        <a class="underline" href="#people">
          {actor.type === 'user' ? actor.user.id : actor.type}
        </a>
      {/snippet}
      {#snippet target(target)}
        <a class="underline" href="#{target.type}/{target.id}">{target.type} {target.id}</a>
      {/snippet}
      <AuditLog.Table>
        <AuditLog.Column field="occurredAt" />
        <AuditLog.Column field="actor" />
        <AuditLog.Column field="action" />
        <AuditLog.Column field="target" />
        <AuditLog.Column field="affectedUser" />
      </AuditLog.Table>
      <AuditLog.Detail />
    </AuditLog.Root>
  {/await}
</Story>
