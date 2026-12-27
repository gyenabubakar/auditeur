<script lang="ts">
  /*
   * When an erasure by key destruction is complete. Lin's key is destroyed in the live database on day 0. Each night
   * makes one backup, kept for 7 days. A backup from a night before day 0 still holds her key.
   */
  const KEPT = 7;

  let day = $state(2);

  const backups = $derived(
    Array.from({ length: KEPT }, (_, index) => {
      const night = day - KEPT + index;

      return { night, holdsKey: night < 0 };
    }),
  );
  const left = $derived(backups.filter((backup) => backup.holdsKey).length);
  const title = $derived.by(() => {
    if (left === 0) return 'No copy of Lin’s key is left: the erasure is complete';

    return `${left} of ${KEPT} backups can still bring Lin’s data back`;
  });

  function nightLabel(night: number) {
    if (night < 0) return `−${-night}`;

    return night === 0 ? '0' : `+${night}`;
  }
</script>

{#snippet keyGlyph()}
  <svg class="glyph" viewBox="0 0 20 12" aria-hidden="true">
    <circle cx="5" cy="6" r="3.6" />
    <path d="M8.6 6H19M15.5 6v3.5M18.5 6v2.5" />
  </svg>
{/snippet}

<div class="kb">
  <p class="title" aria-live="polite">{title}</p>

  <label class="slider">
    <span class="mono">day {day}</span>
    <input type="range" min="0" max={KEPT} step="1" bind:value={day} aria-label="Days since the erasure" />
  </label>

  <p class="part mono">live database</p>
  <div class="box live">
    <span>Lin’s key: <strong>destroyed</strong> on day 0</span>
  </div>

  <p class="part mono">nightly backups, kept {KEPT} days</p>
  <ul class="backups">
    {#each backups as backup (backup.night)}
      <li class="box backup" class:holds={backup.holdsKey}>
        <span class="mono night">{nightLabel(backup.night)}</span>
        {#if backup.holdsKey}
          {@render keyGlyph()}
          <span class="state">key</span>
        {:else}
          <span class="none" aria-hidden="true"></span>
          <span class="state">no key</span>
        {/if}
      </li>
    {/each}
  </ul>
  <p class="legend">the number is the night of the backup, counted from the erasure</p>
</div>

<style>
  .kb {
    max-width: 34rem;
    margin: 0 auto;
    font-size: 12px;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .title {
    min-height: 2.6rem;
    font-weight: 600;
    font-size: 13.5px;
  }

  .slider {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .slider input {
    flex: 1;
    min-width: 0;
    accent-color: var(--ch-r);
  }

  .slider input:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  .part {
    margin: 0.9rem 0 0.3rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .box {
    border: 1px solid var(--border);
    background: var(--card);
  }

  .live {
    padding: 0.4rem 0.6rem;
    border-style: dashed;
  }

  .backups {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 0.3rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .backup {
    display: grid;
    justify-items: center;
    gap: 0.25rem;
    margin: 0;
    padding: 0.4rem 0.1rem;
    color: var(--muted-foreground);
  }

  .backup.holds {
    border-color: var(--ch-r);
    color: var(--ch-r);
  }

  .night {
    font-size: 11px;
  }

  .state {
    font-size: 10.5px;
    white-space: nowrap;
  }

  .glyph {
    width: 20px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .none {
    width: 14px;
    height: 12px;
    background: linear-gradient(currentColor, currentColor) center / 100% 1.5px no-repeat;
  }

  .legend {
    margin-top: 0.6rem;
    font-size: 11px;
    color: var(--muted-foreground);
    text-align: center;
  }
</style>
