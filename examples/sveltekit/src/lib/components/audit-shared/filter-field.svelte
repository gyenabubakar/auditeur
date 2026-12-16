<script lang="ts">
  import type { FilterInputState } from '@auditeur/svelte';
  import { Input } from '#lib/components/ui/input/index.js';

  interface Props {
    input: FilterInputState;
    label: string;
    placeholder?: string;
    /** Shown under the input, and marks it invalid. */
    error?: string | null;
    /** On Enter, when no suggestion is highlighted. */
    onapply?: () => void;
  }

  let { input, label, placeholder, error = null, onapply }: Props = $props();

  const id = $props.id();
  let open = $state(false);
  const showSuggestions = $derived(open && input.suggestions.length > 0);

  function caretOf(event: Event): void {
    const field = event.currentTarget as HTMLInputElement;

    input.caret = field.selectionStart ?? field.value.length;
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open = true;
      input.move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      if (showSuggestions && input.acceptHighlighted()) {
        event.preventDefault();
        return;
      }

      open = false;

      if (onapply) {
        event.preventDefault();
        onapply();
      }
    } else if (event.key === 'Escape') {
      open = false;
      input.highlighted = -1;
    }
  }
</script>

<div class="relative flex flex-col gap-1.5">
  <label for="{id}-input" class="sr-only">{label}</label>
  <Input
    id="{id}-input"
    role="combobox"
    autocomplete="off"
    spellcheck={false}
    dir="ltr"
    class="font-mono text-sm"
    {placeholder}
    aria-expanded={showSuggestions}
    aria-controls="{id}-suggestions"
    aria-autocomplete="list"
    aria-activedescendant={input.highlighted >= 0 ? `${id}-option-${input.highlighted}` : undefined}
    aria-invalid={error !== null}
    aria-describedby={error === null ? undefined : `${id}-error`}
    value={input.text}
    oninput={(event: Event) => {
      const field = event.currentTarget as HTMLInputElement;

      input.setText(field.value, field.selectionStart ?? field.value.length);
      open = true;
    }}
    onclick={caretOf}
    onkeyup={caretOf}
    onfocus={() => (open = true)}
    onblur={() => (open = false)}
    {onkeydown}
  />

  <!-- Filter keys read left to right in any language, like the input, so `left-0`, not `start-0`. -->
  <ul
    id="{id}-suggestions"
    role="listbox"
    aria-label={label}
    hidden={!showSuggestions}
    dir="ltr"
    class="bg-popover text-popover-foreground absolute top-full left-0 z-50 mt-1 max-h-72 w-full overflow-y-auto sm:w-80 rounded-md border p-1 shadow-md"
  >
    {#each input.suggestions as suggestion, index (suggestion.insert)}
      <!-- The look of shadcn's Command items: the mouse and the arrow keys move one highlight. -->
      <li
        id="{id}-option-{index}"
        role="option"
        aria-selected={index === input.highlighted}
        class="aria-selected:bg-accent aria-selected:text-accent-foreground flex cursor-default items-center rounded-sm px-2 py-1.5 font-mono text-sm select-none"
        {@attach (node) => {
          if (index === input.highlighted) node.scrollIntoView({ block: 'nearest' });
        }}
        onmousemove={() => (input.highlighted = index)}
        onmousedown={(event: MouseEvent) => {
          event.preventDefault();
          input.accept(suggestion);
        }}
      >
        {suggestion.label}
      </li>
    {/each}
  </ul>

  {#if error !== null}
    <p id="{id}-error" class="text-destructive text-sm">{error}</p>
  {/if}
</div>
