<script module lang="ts">
  import { ar, de, fr, he } from '@auditeur/svelte/translations';
  import { defineMeta } from '@storybook/svelte-vite';
  import AllColumnsPage from '$lib/_test/all-columns-page.svelte';
  import AuditLogPage from '$lib/_test/audit-log-page.svelte';
  import { fixtureSource, longSource, pagedSource, stateSources } from '$lib/_test/fixture-source.js';
  import { userLabel } from './format.js';
  import * as AuditLog from './index.js';

  /** Pages of 50 that take a moment, so the rows loading near the end can be seen. */
  async function slowPages() {
    const source = await pagedSource(500);
    const query = source.query;

    source.query = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 800));

      return query(input);
    };

    return source;
  }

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

<Story name="Page in Arabic, right to left">
  {#await fixtureSource() then source}
    <AuditLogPage {source} locale="ar" translation={ar} />
  {/await}
</Story>

<Story name="Every column in Hebrew, right to left">
  {#await fixtureSource() then source}
    <AllColumnsPage {source} locale="he" translation={he} />
  {/await}
</Story>

<Story name="Every column, and one of your own">
  {#await fixtureSource() then source}
    <AllColumnsPage {source} />
  {/await}
</Story>

<Story name="Long list of 10,000 rows">
  {#await longSource(10_000) then source}
    <AuditLogPage {source} />
  {/await}
</Story>

<Story name="Load more on scroll">
  {#await slowPages() then source}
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
      {#snippet user(user)}
        <a class="font-medium underline-offset-4 hover:underline" href="#people/{user.id}">
          {userLabel(user)}
        </a>
      {/snippet}
      {#snippet target(target)}
        <a class="underline-offset-4 hover:underline" href="#{target.type}/{target.id}">
          {typeof target.name === 'string' ? target.name : `${target.type} ${target.id}`}
        </a>
      {/snippet}
      <AuditLog.Table>
        <AuditLog.Column field="occurredAt" />
        <AuditLog.Column field="actor" />
        <AuditLog.Column field="action" />
        <AuditLog.Column field="target" />
        <AuditLog.Column field="affectedUser" />
      </AuditLog.Table>
      <AuditLog.Pagination />
      <AuditLog.Detail />
    </AuditLog.Root>
  {/await}
</Story>
