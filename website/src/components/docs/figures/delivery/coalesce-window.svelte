<script lang="ts">
  import { onDestroy } from 'svelte';

  /*
   * auth.login_failed coalesces with key [ip, identifier], after: 5, window: 10m (packages/core/src/catalog/auth.ts).
   * Past `after`, a write only raises the count in auditeur_coalesce. Once the window has ended, deliver() writes
   * one audit_log.coalesced entry and removes the window (packages/core/src/delivery/coalesce.ts).
   */
  const AFTER = 5;
  const TIMES = ['10:02:07', '10:02:09', '10:02:12', '10:02:15', '10:02:18', '10:02:21', '10:02:24', '10:02:27'];

  let fired = $state(0);
  let closed = $state(false);
  let timer: ReturnType<typeof setInterval> | undefined;

  const firing = $derived(fired > 0 && fired < TIMES.length);
  const counted = $derived(closed ? 0 : fired);
  const clock = $derived.by(() => {
    if (closed) return '10:10:04';
    if (fired === 0) return '10:02:00';
    return TIMES[fired - 1];
  });

  const title = $derived.by(() => {
    if (closed) return 'The window ended: deliver() writes one summary with the exact count';
    if (fired === 0) return 'Same IP, same login name, inside 10:00–10:10';
    if (fired === TIMES.length) return '8 attempts: 5 entries in the log, 3 only counted';
    return fired <= AFTER ? `Attempt ${fired} is written in full` : `Attempt ${fired} only raises the count`;
  });

  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  function fire() {
    fired = 1;
    timer = setInterval(() => {
      fired += 1;
      if (fired === TIMES.length) stop();
    }, 700);
  }

  function next() {
    if (fired === 0) fire();
    else if (!closed) closed = true;
  }

  function reset() {
    stop();
    fired = 0;
    closed = false;
  }

  onDestroy(stop);
</script>

<div class="fig">
  <div class="head">
    <p class="count mono">
      {clock}
      <span class="sep"></span>
      key ["203.0.113.7", "lin@acme.dev"]
    </p>
    <p class="title" aria-live="polite">{title}</p>
  </div>

  <div class="stage">
    <div class="box">
      <p class="box-name">login form</p>
      <ol class="attempts">
        {#each TIMES as at, index (at)}
          <li class:on={index < fired} class:held={index >= AFTER}>
            <span class="n mono">{index + 1}</span>
            <span class="t mono">{at.slice(3)}</span>
          </li>
        {/each}
      </ol>
      <p class="legend"><span class="sw"></span>written <span class="sw held"></span>counted</p>
    </div>

    <div class="wire" aria-hidden="true">
      {#key fired}
        {#if fired > 0 && !closed}
          <span class="packet" class:held={fired > AFTER}>audit.log.Event()</span>
        {/if}
      {/key}
    </div>

    <div class="box db">
      <p class="box-name">log database</p>
      <p class="table mono">auditeur_events</p>
      <ul class="rows">
        {#each { length: AFTER } as _, index (index)}
          <li class="mono" class:hide={index >= fired}>
            auth.login_failed <span class="dim">{TIMES[index].slice(3)}</span>
          </li>
        {/each}
        <li class="mono summary" class:hide={!closed}>
          audit_log.coalesced <span class="dim">count</span> 8 <span class="dim">heldBack</span> 3
        </li>
      </ul>
      <p class="table mono">auditeur_coalesce</p>
      <div class="counter mono" class:gone={closed} class:idle={fired === 0}>
        <span class="dim">4be0c1…</span>
        <span>count <b>{counted}</b></span>
      </div>
    </div>
  </div>

  <div class="controls">
    <button type="button" class="primary" onclick={next} disabled={firing || closed}>
      {fired === 0 ? 'fire 8 failed logins' : 'end the window, run deliver()'}
    </button>
    <button type="button" onclick={reset} disabled={fired === 0}>reset</button>
  </div>
</div>

<style>
  .fig {
    max-width: 44rem;
    margin: 0 auto;
    container-type: inline-size;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .head {
    min-height: 3.5rem;
    margin-bottom: 1rem;
  }

  .count {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    font-size: 11.5px;
    color: var(--muted-foreground);
  }

  .sep {
    width: 1px;
    height: 0.75rem;
    background: var(--border);
  }

  .title {
    margin-top: 0.4rem;
    font-weight: 600;
    font-size: 14px;
  }

  .stage {
    display: grid;
    grid-template-columns: minmax(0, 11.5rem) minmax(4rem, 1fr) minmax(0, 16rem);
    align-items: center;
  }

  .box {
    border: 1px solid var(--border);
    background: var(--card);
    padding: 0.75rem;
  }

  .box.db {
    border-width: 1.5px;
  }

  .box-name {
    margin-bottom: 0.6rem;
    font-size: 12px;
    font-weight: 500;
  }

  .attempts {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .attempts li {
    display: grid;
    justify-items: center;
    margin: 0;
    padding: 0.25rem 0;
    border: 1px dashed var(--border);
    color: var(--muted-foreground);
    opacity: 0.45;
    transition:
      opacity 0.2s,
      border-color 0.2s;
  }

  .attempts li.on {
    opacity: 1;
    border: 1px solid var(--foreground);
    color: var(--foreground);
  }

  .attempts li.on.held {
    border: 1px dashed var(--ch-r);
    color: var(--ch-r);
  }

  .n {
    font-size: 12px;
    font-weight: 600;
  }

  .t {
    font-size: 10.5px;
  }

  .legend {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-top: 0.6rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .sw {
    width: 0.65rem;
    height: 0.65rem;
    border: 1px solid var(--foreground);
  }

  .sw.held {
    margin-left: 0.4rem;
    border: 1px dashed var(--ch-r);
  }

  .table {
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .rows {
    display: grid;
    gap: 0.2rem;
    margin: 0.3rem 0 0.7rem;
    padding: 0;
    list-style: none;
  }

  .rows li {
    margin: 0;
    padding: 0.1rem 0.35rem;
    border: 1px solid var(--border);
    font-size: 10.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    animation: land 0.4s ease-out;
  }

  .rows li.hide {
    visibility: hidden;
    animation: none;
  }

  .rows li.summary {
    white-space: normal;
    border-color: var(--ch-a);
    background: color-mix(in oklab, var(--ch-a) 14%, transparent);
  }

  .dim {
    color: var(--muted-foreground);
  }

  .counter {
    display: flex;
    justify-content: space-between;
    margin-top: 0.3rem;
    padding: 0.1rem 0.35rem;
    border: 1px solid var(--ch-r);
    font-size: 10.5px;
    transition: opacity 0.3s;
  }

  .counter b {
    color: var(--ch-r);
    font-weight: 600;
  }

  .counter.idle {
    border-style: dashed;
    border-color: var(--border);
    opacity: 0.45;
  }

  .counter.gone {
    opacity: 0.25;
    border-style: dashed;
    text-decoration: line-through;
  }

  .wire {
    position: relative;
    height: 4rem;
    margin: 0 -1px;
  }

  .wire::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    border-top: 1px solid var(--border);
  }

  .packet {
    position: absolute;
    top: calc(50% - 1.45rem);
    white-space: nowrap;
    padding: 0.05rem 0.35rem;
    font-family: var(--font-mono);
    font-size: 10.5px;
    border: 1px solid currentColor;
    background: var(--card);
    color: var(--foreground);
    animation: there 0.6s ease-in-out forwards;
  }

  .packet.held {
    border-style: dashed;
    color: var(--ch-r);
  }

  @keyframes there {
    from {
      left: 0;
      transform: translateX(0);
      opacity: 0;
    }
    15% {
      opacity: 1;
    }
    to {
      left: 100%;
      transform: translateX(-100%);
      opacity: 1;
    }
  }

  @keyframes land {
    from {
      background: color-mix(in oklab, var(--ch-e) 25%, transparent);
    }
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 1.1rem;
  }

  .controls button {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--foreground);
    cursor: pointer;
  }

  .controls button.primary {
    border-color: var(--ch-e);
  }

  .controls button:hover:not(:disabled) {
    border-color: var(--muted-foreground);
  }

  .controls button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .controls button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }

  @container (max-width: 30rem) {
    .head {
      min-height: 6.2rem;
    }

    .sep {
      display: none;
    }

    .stage {
      grid-template-columns: minmax(0, 1fr);
    }

    .wire {
      height: 3.5rem;
    }

    .wire::before {
      left: 50%;
      right: auto;
      top: 0;
      bottom: 0;
      border-top: 0;
      border-left: 1px solid var(--border);
    }

    .packet {
      left: calc(50% + 0.5rem);
      transform: none;
      animation-name: down;
    }
  }

  @keyframes down {
    from {
      top: 0;
      opacity: 0;
    }
    to {
      top: calc(100% - 1.2rem);
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .packet,
    .rows li {
      animation-duration: 0.01s;
    }

    .attempts li,
    .counter {
      transition: none;
    }
  }
</style>
