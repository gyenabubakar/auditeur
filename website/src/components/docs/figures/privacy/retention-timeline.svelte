<script lang="ts">
  /*
   * retention: { tiers: { critical: '7y', standard: '1y', noisy: '90d' } } and purge() (packages/core/src/lifecycle,
   * packages/postgres/src/adapter/lifecycle.ts): an entry older than its tier's cutoff is deleted unless an active
   * hold covers it. Ages are in months; 90 days is drawn as 3 months. The axis is not to scale.
   */
  type Tier = 'noisy' | 'standard' | 'critical';
  type Entry = { id: number; tier: Tier; age: number; held?: boolean; purged?: boolean };

  const TIERS: { tier: Tier; keep: string; months: number; action: string }[] = [
    { tier: 'noisy', keep: '90d', months: 3, action: 'page.viewed' },
    { tier: 'standard', keep: '1y', months: 12, action: 'member.invited' },
    { tier: 'critical', keep: '7y', months: 84, action: 'member.role_updated' },
  ];

  const START: Entry[] = [
    { id: 1, tier: 'noisy', age: 0 },
    { id: 2, tier: 'noisy', age: 1 },
    { id: 3, tier: 'noisy', age: 2 },
    { id: 4, tier: 'standard', age: 1 },
    { id: 5, tier: 'standard', age: 5 },
    { id: 6, tier: 'standard', age: 8, held: true },
    { id: 7, tier: 'standard', age: 10 },
    { id: 8, tier: 'critical', age: 3 },
    { id: 9, tier: 'critical', age: 30 },
    { id: 10, tier: 'critical', age: 70 },
  ];

  /* Months of age to a place on the bar: the three cutoffs get room, the rest is squeezed. */
  const SCALE: [number, number][] = [
    [0, 0],
    [3, 20],
    [12, 44],
    [84, 86],
    [120, 100],
  ];

  function at(months: number) {
    if (months >= 120) return 100;
    const i = SCALE.findIndex((point) => point[0] > months);
    const [m0, p0] = SCALE[i - 1];
    const [m1, p1] = SCALE[i];
    return p0 + ((months - m0) / (m1 - m0)) * (p1 - p0);
  }

  let passed = $state(0);
  let purged = $state<number[]>([]);
  let report = $state<{ tier: Tier; deleted: number }[] | null>(null);

  function cutoff(tier: Tier) {
    return TIERS.find((t) => t.tier === tier)!.months;
  }

  function ageOf(entry: Entry) {
    return entry.age + passed;
  }

  function past(entry: Entry) {
    return ageOf(entry) > cutoff(entry.tier);
  }

  const due = $derived(START.filter((e) => !purged.includes(e.id) && past(e) && !e.held));

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const today = $derived(`10 ${MONTHS[(11 + passed) % 12]} ${2026 + Math.floor((11 + passed) / 12)}`);

  const title = $derived.by(() => {
    if (report) {
      const deleted = report.reduce((n, r) => n + r.deleted, 0);
      const held = START.some((e) => e.held && past(e)) ? '; the held entry stays' : '';

      return `purge() deleted ${deleted}${held}`;
    }

    if (due.length > 0) {
      const verb = due.length === 1 ? 'entry is' : 'entries are';

      return `${due.length} ${verb} past retention: run purge()`;
    }

    return 'Move time on and watch entries cross their cutoff';
  });

  function move(months: number) {
    passed += months;
    report = null;
  }

  function purge() {
    report = (['critical', 'standard', 'noisy'] as Tier[]).map((tier) => ({
      tier,
      deleted: due.filter((e) => e.tier === tier).length,
    }));
    purged = [...purged, ...due.map((e) => e.id)];
  }

  function reset() {
    passed = 0;
    purged = [];
    report = null;
  }
</script>

<div class="rt">
  <div class="head">
    <p class="today mono">today <b>{today}</b></p>
    <p class="title" aria-live="polite">{title}</p>
  </div>

  <div class="buttons">
    <button type="button" onclick={() => move(3)}>+3 months</button>
    <button type="button" onclick={() => move(12)}>+1 year</button>
    <button type="button" class="go" onclick={purge} disabled={due.length === 0}>purge()</button>
    <button type="button" class="reset" onclick={reset} disabled={passed === 0}>reset</button>
  </div>

  <div class="lanes">
    {#each TIERS as tier (tier.tier)}
      <div class="lane">
        <p class="lane-name">
          <span class="mono">{tier.tier}</span>
          <span class="muted">keep {tier.keep}</span>
          <span class="mono muted action">{tier.action}</span>
        </p>
        <div class="bar">
          <span class="kept-zone" style:width={`${at(tier.months)}%`}></span>
          <span class="cut" style:left={`${at(tier.months)}%`}></span>
          {#each START.filter((e) => e.tier === tier.tier) as entry, index (entry.id)}
            {@const gone = purged.includes(entry.id)}
            <span
              class="entry"
              class:late={past(entry) && !entry.held}
              class:held={entry.held}
              class:gone
              style:left={`${at(ageOf(entry))}%`}
              style:top={`${[50, 22, 78][index % 3]}%`}
              title={entry.held ? 'under a hold' : undefined}
            ></span>
          {/each}
        </div>
      </div>
    {/each}
    <p class="axis mono"><span>new</span><span>age →</span><span>old</span></p>
  </div>

  <p class="legend">
    <span><span class="entry swatch"></span>kept</span>
    <span><span class="entry swatch late"></span>past retention</span>
    <span><span class="entry swatch held"></span>under a hold</span>
  </p>

  <p class="report mono" class:hide={!report}>
    {#if report}
      {#each report as line (line.tier)}
        <span>{line.tier}: deleted {line.deleted}</span>
      {/each}
    {:else}
      &nbsp;
    {/if}
  </p>
</div>

<style>
  .rt {
    max-width: 38rem;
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
    min-height: 3.2rem;
  }

  .today {
    font-size: 11.5px;
    color: var(--muted-foreground);
  }

  .today b {
    color: var(--ch-a);
    font-weight: 500;
  }

  .title {
    margin-top: 0.2rem;
    font-weight: 600;
    font-size: 13.5px;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: 0.5rem 0 0.9rem;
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

  button.go:not(:disabled) {
    border-color: var(--destructive);
    color: var(--destructive);
  }

  .reset {
    margin-left: auto;
  }

  .lanes {
    display: grid;
    gap: 0.8rem;
  }

  .lane-name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.6rem;
    margin-bottom: 0.3rem;
    font-size: 12px;
  }

  .lane-name .muted {
    font-size: 11px;
  }

  .action {
    margin-left: auto;
  }

  .bar {
    position: relative;
    height: 3.4rem;
    border: 1px solid var(--border);
    background: var(--card);
  }

  .kept-zone {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: color-mix(in oklab, var(--ch-e) 8%, transparent);
  }

  .cut {
    position: absolute;
    top: -1px;
    bottom: -1px;
    border-left: 1.5px solid var(--ch-e);
  }

  /* One entry: green while kept, dashed once past its cutoff, blue under a hold, faded away once purged. */
  .entry {
    position: absolute;
    width: 12px;
    height: 12px;
    margin: -6px 0 0 2px;
    border: 1.5px solid var(--ch-e);
    background: color-mix(in oklab, var(--ch-e) 25%, var(--card));
    transition:
      left 0.6s ease-in-out,
      opacity 0.5s,
      border-color 0.3s 0.4s,
      background 0.3s 0.4s;
  }

  .entry.late {
    border: 1.5px dashed var(--destructive);
    background: var(--card);
  }

  .entry.held {
    border-color: var(--ch-a);
    background: color-mix(in oklab, var(--ch-a) 30%, var(--card));
    box-shadow: 0 0 0 3px color-mix(in oklab, var(--ch-a) 20%, transparent);
  }

  .entry.gone {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 0.5s,
      visibility 0s 0.5s;
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 1rem;
    margin-top: 0.6rem;
    font-size: 11px;
    color: var(--muted-foreground);
  }

  .legend > span {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }

  .entry.swatch {
    position: static;
    margin: 0;
  }

  .axis {
    display: flex;
    justify-content: space-between;
    margin-top: -0.4rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .report {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.2rem;
    min-height: 1.6em;
    margin-top: 0.6rem;
    font-size: 11px;
  }

  @container (max-width: 28rem) {
    .action {
      display: none;
    }

    .report {
      min-height: 3.4em;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .entry,
    .entry.gone {
      transition: none;
    }
  }
</style>
