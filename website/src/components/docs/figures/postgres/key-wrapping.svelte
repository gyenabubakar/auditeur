<script lang="ts">
  /*
   * The two levels of keys (packages/core/src/crypto.ts, packages/postgres/src/adapter/key-store.ts): the KEK wraps
   * each person's data key (AES-KW), and each data key encrypts that person's values in the entries (AES-256-GCM).
   * Destroying a data key sets its `wrapped` to null; the entries keep the same bytes.
   */
  type Person = 'usr_ada' | 'usr_lin' | 'usr_sam';

  const PEOPLE: { id: Person; name: string; kid: string }[] = [
    { id: 'usr_ada', name: 'Ada', kid: 'sk_4f1c…' },
    { id: 'usr_lin', name: 'Lin', kid: 'sk_b70d…' },
    { id: 'usr_sam', name: 'Sam', kid: 'sk_9e27…' },
  ];

  const ENTRIES: { action: string; values: Partial<Record<Person, string[]>> }[] = [
    { action: 'member.role_updated', values: { usr_ada: ['email'], usr_lin: ['name', 'email'] } },
    { action: 'member.invited', values: { usr_lin: ['email'], usr_sam: ['email'] } },
    { action: 'member.removed', values: { usr_ada: ['email'], usr_sam: ['name', 'email'] } },
  ];

  const ALL = ENTRIES.reduce((sum, e) => sum + Object.values(e.values).reduce((n, v) => n + v.length, 0), 0);

  let destroyed = $state<Person[]>([]);

  const lost = $derived(
    ENTRIES.reduce((sum, e) => sum + destroyed.reduce((n, p) => n + (e.values[p]?.length ?? 0), 0), 0),
  );
  const title = $derived.by(() => {
    if (destroyed.length === 0) return 'Press a data key to destroy it';
    if (destroyed.length === PEOPLE.length) return 'Every data key is gone: no value can be read';

    const names = destroyed.map((p) => PEOPLE.find((x) => x.id === p)!.name).join(' and ');

    return `${names}: key gone, ${lost} values unreadable, the other ${ALL - lost} still readable`;
  });

  function destroy(id: Person) {
    if (!destroyed.includes(id)) destroyed = [...destroyed, id];
  }
</script>

{#snippet keyGlyph()}
  <svg class="glyph key-glyph" viewBox="0 0 20 12" aria-hidden="true">
    <circle cx="5" cy="6" r="3.6" />
    <path d="M8.6 6H19M15.5 6v3.5M18.5 6v2.5" />
  </svg>
{/snippet}

{#snippet lockGlyph()}
  <svg class="glyph lock-glyph" viewBox="0 0 12 14" aria-hidden="true">
    <rect x="1.5" y="6" width="9" height="7" />
    <path d="M3.5 6V4a2.5 2.5 0 0 1 5 0v2" />
  </svg>
{/snippet}

<div class="kw">
  <div class="head">
    <p class="title" aria-live="polite">{title}</p>
    <button type="button" class="reset" onclick={() => (destroyed = [])} disabled={destroyed.length === 0}>
      reset
    </button>
  </div>

  <div class="kek-row">
    <div class="kek">
      <span class="kek-name">{@render keyGlyph()} KEK <span class="mono">kek_1</span></span>
      <span class="where">your secret store</span>
    </div>
  </div>

  <div class="bus" aria-hidden="true"><span class="label">wraps</span></div>

  <div class="heads">
    {#each PEOPLE as person (person.id)}
      {@const gone = destroyed.includes(person.id)}
      <div class="col-head">
        <button
          type="button"
          class="key"
          class:gone
          aria-pressed={gone}
          aria-label={gone ? `${person.name}'s data key, destroyed` : `Destroy ${person.name}'s data key`}
          onclick={() => destroy(person.id)}
        >
          <span class="key-top">{@render lockGlyph()}{@render keyGlyph()}</span>
          <span class="mono kid">{person.kid}</span>
          <span class="mono owner">{gone ? 'wrapped: null' : person.id}</span>
        </button>
        <span class="stem" class:gone aria-hidden="true">
          {#if person.id === 'usr_ada'}<span class="label">encrypts</span>{/if}
        </span>
      </div>
    {/each}
  </div>

  <div class="entries">
    {#each ENTRIES as entry (entry.action)}
      <div class="row action">
        {#each PEOPLE as person (person.id)}
          <span class="cell" class:gone={destroyed.includes(person.id)}></span>
        {/each}
        <span class="action-name mono">{entry.action}</span>
      </div>
      <div class="row">
        {#each PEOPLE as person (person.id)}
          {@const gone = destroyed.includes(person.id)}
          <div class="cell" class:gone>
            {#each entry.values[person.id] ?? [] as field (field)}
              <span class="enc" class:unreadable={gone}>
                {@render lockGlyph()}<span class="mono">{field}</span>
              </span>
            {/each}
          </div>
        {/each}
      </div>
    {/each}
  </div>

  <p class="legend">
    keys in <span class="mono">auditeur_keys</span> · values in <span class="mono">auditeur_events</span>
  </p>
</div>

<style>
  .kw {
    max-width: 34rem;
    margin: 0 auto;
    container-type: inline-size;
    font-size: 12px;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2.6rem;
    margin-bottom: 0.75rem;
  }

  .title {
    flex: 1;
    font-weight: 600;
    font-size: 13.5px;
  }

  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }

  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  .reset {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--border);
    background: var(--card);
  }

  .reset:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .glyph {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .key-glyph {
    width: 20px;
    height: 12px;
  }

  .lock-glyph {
    width: 10px;
    height: 12px;
  }

  .kek-row {
    display: flex;
    justify-content: center;
  }

  .kek {
    display: grid;
    justify-items: center;
    gap: 0.15rem;
    padding: 0.5rem 0.9rem;
    border: 1.5px solid var(--ch-a);
    background: var(--card);
  }

  .kek-name {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 600;
    color: var(--ch-a);
  }

  .where {
    font-size: 11px;
    color: var(--muted-foreground);
  }

  .label {
    position: absolute;
    font-size: 10.5px;
    font-family: var(--font-mono);
    color: var(--muted-foreground);
    white-space: nowrap;
  }

  /* A line down from the KEK, then across to the three keys. */
  .bus {
    position: relative;
    height: 1.4rem;
  }

  .bus::before {
    content: '';
    position: absolute;
    left: 50%;
    top: 0;
    height: 100%;
    border-left: 1.5px solid var(--ch-a);
  }

  .bus::after {
    content: '';
    position: absolute;
    left: calc(100% / 6);
    right: calc(100% / 6);
    bottom: 0;
    border-top: 1.5px solid var(--ch-a);
  }

  .bus .label {
    left: calc(50% + 0.4rem);
    top: 0.1rem;
  }

  .heads,
  .row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .col-head {
    display: grid;
    justify-items: center;
  }

  .col-head::before {
    content: '';
    height: 0.6rem;
    border-left: 1.5px solid var(--ch-a);
  }

  .key {
    display: grid;
    justify-items: center;
    gap: 0.1rem;
    width: calc(100% - 0.5rem);
    max-width: 9.5rem;
    padding: 0.4rem 0.3rem;
    border: 1.5px solid var(--ch-r);
    background: var(--card);
    transition:
      opacity 0.4s,
      border-color 0.4s;
  }

  .key:hover:not(.gone) {
    background: color-mix(in oklab, var(--ch-r) 10%, var(--card));
  }

  .key-top {
    display: flex;
    align-items: center;
    gap: 0.2rem;
    color: var(--ch-r);
  }

  .key-top .lock-glyph {
    color: var(--ch-a);
  }

  .kid {
    font-size: 11px;
  }

  .owner {
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .key.gone {
    opacity: 0.6;
    border-style: dashed;
    border-color: var(--muted-foreground);
    cursor: default;
  }

  .key.gone .key-top,
  .key.gone .key-top .lock-glyph,
  .key.gone .kid {
    color: var(--muted-foreground);
  }

  .key.gone .kid {
    text-decoration: line-through;
  }

  .stem {
    position: relative;
    height: 1.4rem;
    border-left: 1.5px solid var(--ch-r);
  }

  .stem .label {
    top: 0.2rem;
    left: 0.35rem;
  }

  .stem.gone {
    border-left-style: dashed;
    border-left-color: var(--muted-foreground);
  }

  .entries {
    border: 1px solid var(--border);
    background: var(--card);
  }

  .row {
    position: relative;
  }

  .row.action {
    height: 1.4rem;
    border-top: 1px solid var(--border);
  }

  .row.action:first-child {
    border-top: 0;
  }

  .action-name {
    position: absolute;
    left: 0.3rem;
    top: 0.2rem;
    padding: 0 0.3rem;
    background: var(--card);
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .cell {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-content: center;
    gap: 0.25rem;
    min-height: 1.9rem;
    padding: 0 0.2rem 0.35rem;
    /* The column's line, so each value sits under its key. */
    background-image: linear-gradient(var(--ch-r), var(--ch-r));
    background-size: 1.5px 100%;
    background-position: center;
    background-repeat: no-repeat;
  }

  .action .cell {
    min-height: 0;
  }

  .cell.gone {
    background-image: repeating-linear-gradient(var(--muted-foreground) 0 3px, transparent 3px 6px);
  }

  .enc {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.05rem 0.35rem;
    border: 1px solid var(--ch-r);
    background: var(--card);
    color: var(--ch-r);
    font-size: 10.5px;
    transition:
      color 0.4s,
      border-color 0.4s;
  }

  .enc.unreadable {
    color: var(--muted-foreground);
    border-color: var(--border);
    background: repeating-linear-gradient(
      -45deg,
      var(--muted),
      var(--muted) 3px,
      color-mix(in oklab, var(--muted-foreground) 9%, var(--muted)) 3px,
      color-mix(in oklab, var(--muted-foreground) 9%, var(--muted)) 6px
    );
  }

  .legend {
    margin-top: 0.6rem;
    font-size: 11px;
    color: var(--muted-foreground);
    text-align: center;
  }

  @container (max-width: 26rem) {
    .head {
      min-height: 4.2rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .key,
    .enc {
      transition: none;
    }
  }
</style>
