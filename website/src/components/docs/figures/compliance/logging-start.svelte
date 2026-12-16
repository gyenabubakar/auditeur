<script lang="ts">
  /*
   * An evidence answer for the period 2026-03..2026-08 (packages/core/src/compliance/evidence.ts):
   * startsBeforeLogging is period start < loggingStartedAt. Nothing before loggingStartedAt is ever in the log.
   */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'];
  const FROM = 2;
  const TO = 7;

  let start = $state(4);

  function inPeriod(index: number) {
    return index >= FROM && index <= TO;
  }

  const missing = $derived([
    ...MONTHS.filter((_, index) => inPeriod(index) && index < start),
    ...(inPeriod(start) ? [`early ${MONTHS[start]}`] : []),
  ]);
  const startsBefore = $derived(start >= FROM);
  const startedAt = $derived(`2026-${String(start + 1).padStart(2, '0')}-10`);
</script>

<div class="fig">
  <p class="title" aria-live="polite">
    {#if missing.length === 0}
      Set up on {MONTHS[start]} 10: the whole audit period is in the log
    {:else}
      Set up on {MONTHS[start]} 10: {missing.join(', ')} can never be in the log
    {/if}
  </p>

  <div class="timeline">
    <div class="period" style:--from={FROM} style:--to={TO + 1}>
      <span class="mono">audit period</span>
      <i></i>
    </div>

    <div class="months">
      {#each MONTHS as month, index (month)}
        <button
          type="button"
          class="month"
          class:logged={index >= start}
          class:missing={inPeriod(index) && index < start}
          class:start={index === start}
          aria-pressed={index === start}
          aria-label={`Set up Auditeur on ${month} 10, 2026`}
          onclick={() => (start = index)}
        >
          <span class="name mono">{month}</span>
          <span class="bar"><i class:on={index === start && inPeriod(index)}></i></span>
        </button>
      {/each}
    </div>

    <div class="setup" class:flip={start >= 7} style:--at={start}>
      <span class="mono">set up</span>
    </div>
  </div>

  <div class="answer mono">
    <span><span class="k">"loggingStartedAt":</span> "{startedAt}T09:00…"</span>
    <span class:bad={startsBefore} class:ok={!startsBefore}
      ><span class="k">"startsBeforeLogging":</span> {startsBefore}</span
    >
  </div>
</div>

<style>
  .fig {
    max-width: 40rem;
    margin: 0 auto;
    container-type: inline-size;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .title {
    min-height: 2.6rem;
    margin-bottom: 0.75rem;
    font-weight: 600;
    font-size: 14px;
  }

  .timeline {
    --cell: calc(100% / 9);
  }

  .period {
    display: grid;
    gap: 0.2rem;
    margin-left: calc(var(--from) * var(--cell));
    width: calc((var(--to) - var(--from)) * var(--cell));
    text-align: center;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .period i {
    height: 0.45rem;
    border: 1px solid var(--muted-foreground);
    border-bottom: 0;
  }

  .months {
    display: grid;
    grid-template-columns: repeat(9, minmax(0, 1fr));
  }

  .month {
    display: grid;
    gap: 0.3rem;
    padding: 0.3rem 1px 0;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    cursor: pointer;
  }

  .month:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }

  .name {
    font-size: 10.5px;
  }

  .month.start .name {
    color: var(--ch-e);
    font-weight: 600;
  }

  .bar {
    height: 1.6rem;
    border: 1px dashed var(--border);
    transition:
      background 0.3s,
      border-color 0.3s;
  }

  .bar {
    position: relative;
  }

  .bar i {
    position: absolute;
    inset: -1px auto -1px -1px;
    width: 33%;
    visibility: hidden;
  }

  .bar i.on {
    visibility: visible;
  }

  .month:hover .bar {
    border-color: var(--muted-foreground);
  }

  .month.logged .bar {
    border: 1px solid color-mix(in oklab, var(--ch-e) 55%, var(--border));
    background: repeating-linear-gradient(
      90deg,
      color-mix(in oklab, var(--ch-e) 16%, var(--card)) 0 3px,
      color-mix(in oklab, var(--ch-e) 45%, var(--card)) 3px 4px
    );
  }

  .month.missing .bar,
  .bar i {
    border: 1px solid color-mix(in oklab, var(--destructive) 55%, var(--border));
    background: repeating-linear-gradient(
      -45deg,
      var(--card) 0 4px,
      color-mix(in oklab, var(--destructive) 22%, var(--card)) 4px 8px
    );
  }

  .setup {
    position: relative;
    height: 1.8rem;
  }

  .setup span {
    position: absolute;
    top: 0.5rem;
    left: calc((var(--at) + 0.33) * 100% / 9);
    font-size: 10.5px;
    color: var(--ch-e);
    white-space: nowrap;
    transition: left 0.3s ease-in-out;
  }

  .setup span::before {
    content: '';
    position: absolute;
    left: 0;
    bottom: 100%;
    height: 2.9rem;
    border-left: 1.5px solid var(--ch-e);
  }

  .setup span {
    padding-left: 0.3rem;
  }

  .setup.flip span {
    translate: -100% 0;
    padding: 0 0.3rem 0 0;
  }

  .setup.flip span::before {
    left: auto;
    right: 0;
  }

  .answer {
    display: grid;
    gap: 0.15rem;
    margin-top: 0.6rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--border);
    background: var(--card);
    font-size: 11px;
  }

  .k {
    color: var(--muted-foreground);
  }

  .bad {
    color: var(--destructive);
  }

  .ok {
    color: var(--ch-e);
  }

  @media (prefers-reduced-motion: reduce) {
    .bar,
    .setup span {
      transition: none;
    }
  }
</style>
