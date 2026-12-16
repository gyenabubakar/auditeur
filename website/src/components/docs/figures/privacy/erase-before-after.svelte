<script lang="ts">
  import { onMount } from 'svelte';

  /*
   * audit.erase() on Sam (packages/postgres/src/adapter/lifecycle.ts, packages/core/src/decode.ts): the wrapped key
   * in auditeur_keys is set to null, auditeur_events is not touched, and a read gets { $redacted: 'erased' } where
   * the key is missing. The hashes cover the ciphertext, so verify() still passes.
   */
  const TITLES = [
    'Each value is decrypted with its owner’s key',
    'erase(): Sam’s key is destroyed, the entry is not touched',
    'Same bytes, same hash, so verify() passes; query() returns erased',
  ];

  const ROWS = [
    { path: 'actor.email', ct: 'Hq7c…', plain: 'ada@acme.dev', sam: false },
    { path: 'affectedUser.name', ct: '9qLt…', plain: 'Sam Okafor', sam: true },
    { path: 'affectedUser.email', ct: 'Xb2v…', plain: 'sam@acme.dev', sam: true },
  ];

  let phase = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let instant = false;

  const gone = $derived(phase >= 1);
  const erased = $derived(phase >= 2);

  onMount(() => {
    instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return () => clearTimeout(timer);
  });

  function erase() {
    phase = 1;
    timer = setTimeout(() => (phase = 2), instant ? 0 : 1200);
  }

  function reset() {
    clearTimeout(timer);
    phase = 0;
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

<div class="er">
  <div class="head">
    <p class="title" aria-live="polite">{TITLES[phase]}</p>
    <div class="buttons">
      <button type="button" class="go" onclick={erase} disabled={phase > 0}>Erase Sam</button>
      <button type="button" onclick={reset} disabled={phase === 0}>reset</button>
    </div>
  </div>

  <p class="part mono">auditeur_keys</p>
  <div class="keys">
    <div class="key">
      <span class="key-top">{@render lockGlyph()}{@render keyGlyph()}</span>
      <span class="mono">sk_4f1c…</span>
      <span class="mono muted">usr_ada</span>
    </div>
    <div class="key" class:gone>
      <span class="key-top">{@render lockGlyph()}{@render keyGlyph()}</span>
      <span class="mono kid">sk_9e27…</span>
      <span class="mono muted">{gone ? 'wrapped: null' : 'usr_sam'}</span>
    </div>
  </div>

  <div class="table">
    <p class="part mono col-stored">
      auditeur_events #4821
      <span class="same" class:hide={!gone}>unchanged</span>
    </p>
    <p class="part mono col-read">query() returns</p>

    {#each ROWS as row (row.path)}
      {@const cut = row.sam && gone}
      <div class="row">
        <span class="path mono">{row.path}</span>
        <span class="enc" class:held={row.sam && gone}>{@render lockGlyph()}<span class="mono"><span class="enc-tag">$enc&nbsp;</span>{row.ct}</span></span>
        <span class="arrow" class:cut aria-hidden="true">{@render keyGlyph()}</span>
        <span class="slot">
          <span class="mono plain" class:hide={row.sam && erased}>"{row.plain}"</span>
          <span class="erased mono" class:hide={!(row.sam && erased)}>{'{ "$redacted": "erased" }'}</span>
        </span>
      </div>
    {/each}
  </div>

  <div class="chain" aria-label="Hash chain">
    <span class="link mono">#4820</span>
    <span class="joint"></span>
    <span class="link mono this">#4821 · hash 4be1…09c7</span>
    <span class="joint"></span>
    <span class="link mono">#4822</span>
    <span class="verify mono" class:pulse={erased}>✓ verify(): ok</span>
  </div>
</div>

<style>
  .er {
    max-width: 36rem;
    margin: 0 auto;
    container-type: inline-size;
    font-size: 12px;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .muted {
    color: var(--muted-foreground);
  }

  .hide {
    visibility: hidden;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
    min-height: 3rem;
    margin-bottom: 0.5rem;
  }

  .title {
    flex: 1 1 16rem;
    font-weight: 600;
    font-size: 13.5px;
  }

  .buttons {
    display: flex;
    gap: 0.4rem;
  }

  button {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 0.2rem 0.6rem;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--foreground);
    cursor: pointer;
  }

  button:hover:not(:disabled) {
    border-color: var(--muted-foreground);
  }

  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  button.go {
    border-color: var(--destructive);
    color: var(--destructive);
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

  .part {
    margin: 0.6rem 0 0.3rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .keys {
    display: flex;
    gap: 0.5rem;
  }

  /* The same key as in the other figures: blue lock = wrapped by the KEK, purple key = a data key. */
  .key {
    display: grid;
    justify-items: center;
    gap: 0.05rem;
    min-width: 7rem;
    padding: 0.35rem 0.5rem;
    border: 1.5px solid var(--ch-r);
    background: var(--card);
    font-size: 11px;
    transition:
      opacity 0.4s,
      border-color 0.4s;
  }

  .key .mono {
    font-size: 10.5px;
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

  .key.gone {
    opacity: 0.6;
    border-style: dashed;
    border-color: var(--muted-foreground);
  }

  .key.gone .key-top,
  .key.gone .key-top .lock-glyph,
  .key.gone .kid {
    color: var(--muted-foreground);
  }

  .key.gone .kid {
    text-decoration: line-through;
  }

  .table {
    display: grid;
    grid-template-columns: auto auto 3rem minmax(0, 1fr);
    align-items: center;
    gap: 0.35rem 0.6rem;
    margin-top: 0.4rem;
    padding: 0.2rem 0.6rem 0.6rem;
    border: 1px solid var(--border);
    background: var(--card);
  }

  .col-stored {
    grid-column: 1 / 3;
    display: flex;
    gap: 0.5rem;
  }

  .col-read {
    grid-column: 4;
  }

  .same {
    color: var(--ch-a);
  }

  .row {
    display: contents;
  }

  .path {
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .enc {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.05rem 0.35rem;
    border: 1px solid var(--ch-r);
    color: var(--ch-r);
    font-size: 10.5px;
    white-space: nowrap;
    transition: box-shadow 0.4s;
  }

  .enc.held {
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--ch-a) 35%, transparent);
  }

  /* An arrow carrying the key that decrypts the value. */
  .arrow {
    position: relative;
    display: flex;
    justify-content: center;
    height: 12px;
    color: var(--ch-r);
    background: linear-gradient(currentColor, currentColor) center / 100% 1.5px no-repeat;
    transition: color 0.4s;
  }

  .arrow::after {
    content: '';
    position: absolute;
    right: -1px;
    top: 1.5px;
    border: 4.5px solid transparent;
    border-left-color: currentColor;
    border-right: 0;
  }

  .arrow .key-glyph {
    background: var(--card);
    padding: 0 2px;
    box-sizing: content-box;
  }

  .arrow.cut {
    color: var(--muted-foreground);
    opacity: 0.6;
    background: repeating-linear-gradient(90deg, currentColor 0 3px, transparent 3px 6px) center / 100% 1.5px
      no-repeat;
  }

  .slot {
    display: inline-grid;
    justify-items: start;
    min-width: 0;
  }

  .slot > * {
    grid-area: 1 / 1;
    white-space: nowrap;
    font-size: 11px;
  }

  .plain {
    color: var(--foreground);
  }

  /* An erased value: the same hatched look in every figure. */
  .erased {
    padding: 0 0.3rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
    background: repeating-linear-gradient(
      -45deg,
      var(--muted),
      var(--muted) 3px,
      color-mix(in oklab, var(--muted-foreground) 9%, var(--muted)) 3px,
      color-mix(in oklab, var(--muted-foreground) 9%, var(--muted)) 6px
    );
  }

  .erased:not(.hide) {
    animation: appear 0.5s ease-out;
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  .chain {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    row-gap: 0.4rem;
    margin-top: 0.75rem;
  }

  .link {
    padding: 0.05rem 0.4rem;
    border: 1px solid var(--ch-e);
    background: var(--card);
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .link.this {
    color: var(--foreground);
  }

  .joint {
    width: 0.9rem;
    border-top: 1.5px solid var(--ch-e);
  }

  .verify {
    margin-left: auto;
    padding: 0.05rem 0.3rem;
    font-size: 11px;
    color: var(--ch-e);
  }

  .verify.pulse {
    animation: pulse 1s ease-out;
  }

  @keyframes pulse {
    from {
      background: color-mix(in oklab, var(--ch-e) 30%, transparent);
    }
  }

  @container (max-width: 30rem) {
    .table {
      grid-template-columns: auto 1.8rem minmax(0, 1fr);
      gap: 0.2rem 0.4rem;
    }

    .enc-tag {
      display: none;
    }

    .col-stored {
      grid-column: 1 / -1;
      margin-bottom: 0;
    }

    .col-read {
      display: none;
    }

    .path {
      grid-column: 1 / -1;
      margin-top: 0.35rem;
    }

    .verify {
      margin-left: 0;
      flex-basis: 100%;
      padding-left: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .key,
    .enc,
    .arrow {
      transition: none;
    }

    .verify.pulse,
    .erased:not(.hide) {
      animation: none;
    }
  }
</style>
