<script lang="ts">
  import { getAuditStreamsContext } from '@auditeur/svelte';
  import type { FilterInputState } from '@auditeur/svelte';
  import type { CreateStreamInputValue } from 'auditeur';
  import { AuditFilterError, parseFilter } from 'auditeur/filter';
  import type { Snippet } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Registry } from '../audit-shared/registry.svelte.js';
  import { setCreateForm } from './context.js';
  import { destinations } from './destinations.js';
  import type { DestinationField, DestinationType } from './destinations.js';
  import { destinationLabel, useText } from './text.js';

  /** `Destination` children choose the types offered; a `Filter` child adds a filter field. */
  let { children }: { children?: Snippet } = $props();

  const streams = getAuditStreamsContext();
  const types = new Registry<DestinationType>();
  const filters = new Registry<FilterInputState>();
  const id = $props.id();
  const all = useText();
  const text = $derived(all.create);

  let chosen = $state<DestinationType | null>(null);
  let values = $state<Record<string, string>>({});
  let failure = $state.raw<{ error: AuditFilterError; text: string } | null>(null);

  const type = $derived(chosen ?? types.items[0] ?? null);
  const fields: readonly DestinationField[] = $derived(type === null ? [] : destinations[type]);

  setCreateForm({
    addDestination: types.add,
    addFilter: filters.add,
    get filterError() {
      return failure !== null && failure.text === typedFilter() ? failure.error : null;
    },
  });

  function typedFilter(): string {
    return filters.items[0]?.text.trim() ?? '';
  }

  /** The filter typed, or `undefined` for every entry. Throws when it does not parse. */
  function filterOf(): CreateStreamInputValue['filter'] {
    const typed = typedFilter();

    return typed === '' ? undefined : parseFilter(typed);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();

    if (type === null) return;

    let filter: CreateStreamInputValue['filter'];

    try {
      filter = filterOf();
      failure = null;
    } catch (error) {
      if (!(error instanceof AuditFilterError)) throw error;

      failure = { error, text: typedFilter() };
      return;
    }

    const config = Object.fromEntries(Object.entries(values).filter((entry) => entry[1] !== ''));
    const created = await streams.create({
      destination: { type, config },
      ...(filter === undefined ? {} : { filter }),
    });

    if (created) {
      values = {};
      filters.items[0]?.setText('');
    }
  }
</script>

<form class="flex max-w-xl flex-col gap-4 rounded-md border p-4" aria-labelledby="{id}-title" onsubmit={submit}>
  <h3 id="{id}-title" class="font-medium">{text.title}</h3>

  {@render children?.()}

  {#if types.items.length > 1}
    <label class="flex flex-col gap-1.5 text-sm">
      {text.type}
      <select
        class="border-input bg-background h-9 rounded-md border px-3 text-sm"
        value={type}
        onchange={(event) => {
          chosen = event.currentTarget.value as DestinationType;
          values = {};
        }}
      >
        {#each types.items as option (option)}
          <option value={option}>{destinationLabel(all, option)}</option>
        {/each}
      </select>
    </label>
  {/if}

  {#each fields as field (`${type}-${field.name}`)}
      <label class="flex flex-col gap-1.5 text-sm">
        {(type && all.destinations[type]?.fields[field.name]) ?? field.name}
        <Input
          type={field.kind === 'secret' ? 'password' : field.kind}
          required={field.required}
          dir="ltr"
          autocomplete="off"
          placeholder={field.placeholder}
          value={values[field.name] ?? ''}
          oninput={(event: Event) => (values[field.name] = (event.currentTarget as HTMLInputElement).value)}
        />
        {#if field.kind === 'secret'}
          <span class="text-muted-foreground text-xs">{text.secretNote}</span>
        {/if}
      </label>
  {/each}

  {#if streams.error && streams.failedOn === 'new'}
    <p role="alert" class="text-destructive text-sm">{streams.error.message}</p>
  {/if}

  <Button type="submit" class="self-start" disabled={type === null || streams.busy.includes('new')}>
    {text.submit}
  </Button>
</form>
