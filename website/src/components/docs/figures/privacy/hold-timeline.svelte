<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * A legal hold on Sam over time (packages/postgres/src/adapter/lifecycle.ts): while it is active, erase() throws
   * AuditHoldError and destroys nothing; after release(), the same erase destroys Sam's key.
   */
  type Step = {
    date: string;
    title: string;
    call: string;
    result: string;
    tone: 'hold' | 'refused' | 'ok';
  };

  const STEPS: Step[] = [
    {
      date: '3 Mar',
      title: 'Ada places a hold on Sam',
      call: "hold({ subjectId: 'usr_sam' })",
      result: 'hold_01JN4Q… active',
      tone: 'hold',
    },
    {
      date: '12 Mar',
      title: 'Sam asks to be erased: refused',
      call: "erase({ subjectId: 'usr_sam' })",
      result: 'AuditHoldError: Hold hold_01JN4Q… covers usr_sam',
      tone: 'refused',
    },
    {
      date: '20 Jun',
      title: 'The case ends: the hold is released',
      call: "release({ holdId: 'hold_01JN4Q…' })",
      result: 'releasedAt: 2026-06-20…',
      tone: 'hold',
    },
    {
      date: '21 Jun',
      title: 'The same erase goes through',
      call: "erase({ subjectId: 'usr_sam' })",
      result: 'Sam’s key destroyed',
      tone: 'ok',
    },
  ];

  const REFUSED = 1;
  const RELEASED = 2;
  const ERASED = 3;

  let step = $state(0);
  const current = $derived(STEPS[step]);
  const held = $derived(step < RELEASED);
  const erased = $derived(step === ERASED);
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

<div class="ht">
  <Steps titles={STEPS.map((s) => `${s.date}: ${s.title}`)} bind:step every={4400}>
    <div class="axis" aria-hidden="true">
      <span class="band" style:width={held ? `${Math.max(step * 25, 5)}%` : '50%'} class:open={held}></span>
      {#each STEPS as s, index (index)}
        <span class="tick" class:on={index === step} class:past={index < step} style:left={`${index * 25 + 12.5}%`}>
          <span class="dot {s.tone}"></span>
          <span class="date mono">{s.date}</span>
        </span>
      {/each}
    </div>

    <div class="head">
      <p class="title"><span class="mono when">{current.date}</span> {current.title}</p>
    </div>

    <div class="stage">
      <div class="box app">
        <p class="box-name">Acme’s admin screen</p>
        <p class="call mono">{current.call}</p>
        {#key step}
          <p class="result mono {current.tone}">{current.result}</p>
        {/key}
      </div>

      <div class="wire" aria-hidden="true">
        {#key step}
          <span class="packet {current.tone}" class:stop={step === REFUSED}>{current.call.split('(')[0]}()</span>
          {#if step === REFUSED}
            <span class="packet back refused">AuditHoldError</span>
          {/if}
        {/key}
      </div>

      <div class="box sam" class:held class:released={!held}>
        <p class="box-name">
          Sam’s data
          <span class="hold-tag mono">{held ? 'hold active' : 'hold released'}</span>
        </p>
        <div class="key" class:gone={erased}>
          <span class="key-top">{@render lockGlyph()}{@render keyGlyph()}</span>
          <span class="mono kid">sk_9e27…</span>
          <span class="mono owner">{erased ? 'wrapped: null' : 'usr_sam'}</span>
        </div>
        <div class="values">
          <span class="enc" class:unreadable={erased}>{@render lockGlyph()}<span class="mono">name</span></span>
          <span class="enc" class:unreadable={erased}>{@render lockGlyph()}<span class="mono">email</span></span>
        </div>
      </div>
    </div>
  </Steps>
</div>

<style>
  .ht {
    max-width: 40rem;
    margin: 0 auto;
    container-type: inline-size;
    font-size: 12px;
  }

  .mono {
    font-family: var(--font-mono);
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

  /* The timeline: four dates (not to scale), and the hold as a blue band from 3 Mar until it is released. */
  .axis {
    position: relative;
    height: 2.6rem;
    margin-bottom: 0.6rem;
    border-bottom: 1px solid var(--border);
  }

  .band {
    position: absolute;
    left: 12.5%;
    bottom: -4px;
    height: 7px;
    background: color-mix(in oklab, var(--ch-a) 45%, transparent);
    transition: width 0.6s ease-out;
  }

  .band.open {
    background: linear-gradient(
      90deg,
      color-mix(in oklab, var(--ch-a) 45%, transparent) 80%,
      transparent
    );
  }

  .tick {
    position: absolute;
    bottom: -6px;
    display: grid;
    justify-items: center;
    gap: 0.2rem;
    transform: translateX(-50%);
  }

  .tick .date {
    order: -1;
    white-space: nowrap;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .tick.on .date {
    color: var(--foreground);
    font-weight: 600;
  }

  .dot {
    width: 11px;
    height: 11px;
    border: 1.5px solid var(--border);
    background: var(--card);
  }

  .tick.on .dot,
  .tick.past .dot {
    border-color: currentColor;
  }

  .tick.on .dot {
    background: currentColor;
  }

  .hold {
    color: var(--ch-a);
  }

  .refused {
    color: var(--destructive);
  }

  .ok {
    color: var(--ch-e);
  }

  .head {
    min-height: 2.2rem;
    margin-bottom: 0.5rem;
  }

  .title {
    font-weight: 600;
    font-size: 13.5px;
  }

  .when {
    font-weight: 400;
    font-size: 11.5px;
    color: var(--muted-foreground);
    margin-right: 0.3rem;
  }

  .stage {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(4rem, 7rem) minmax(0, 12rem);
    align-items: center;
  }

  .box {
    border: 1px solid var(--border);
    background: var(--card);
    padding: 0.7rem;
  }

  .box-name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.3rem;
    margin-bottom: 0.5rem;
    font-size: 12px;
    font-weight: 500;
  }

  .call {
    font-size: 11px;
    overflow-wrap: anywhere;
  }

  .result {
    min-height: 2.6em;
    margin-top: 0.4rem;
    font-size: 10.5px;
    overflow-wrap: anywhere;
    animation: appear 0.4s ease-out 0.9s backwards;
  }

  .result.refused {
    animation-delay: 1.7s;
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  .sam {
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    border-width: 2px;
    transition:
      border-color 0.4s,
      box-shadow 0.4s;
  }

  .sam .box-name {
    justify-self: stretch;
    margin-bottom: 0;
  }

  .sam.held {
    border-color: var(--ch-a);
    box-shadow: 0 0 0 4px color-mix(in oklab, var(--ch-a) 14%, transparent);
  }

  .sam.released {
    border-style: dashed;
    border-color: color-mix(in oklab, var(--ch-a) 45%, var(--border));
  }

  .hold-tag {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--ch-a);
  }

  .released .hold-tag {
    color: var(--muted-foreground);
  }

  /* The same key and values as in the other figures. */
  .key {
    display: grid;
    justify-items: center;
    gap: 0.05rem;
    min-width: 7rem;
    padding: 0.35rem 0.5rem;
    border: 1.5px solid var(--ch-r);
    transition:
      opacity 0.4s 0.9s,
      border-color 0.4s 0.9s;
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
  }

  .key.gone .key-top,
  .key.gone .key-top .lock-glyph,
  .key.gone .kid {
    color: var(--muted-foreground);
  }

  .key.gone .kid {
    text-decoration: line-through;
  }

  .values {
    display: flex;
    gap: 0.3rem;
  }

  .enc {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.05rem 0.35rem;
    border: 1px solid var(--ch-r);
    color: var(--ch-r);
    font-size: 10.5px;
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
    animation: appear 0.4s ease-out 0.9s backwards;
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
    left: 0;
    white-space: nowrap;
    padding: 0.05rem 0.35rem;
    font-family: var(--font-mono);
    font-size: 10.5px;
    border: 1px solid currentColor;
    background: var(--card);
    animation: there 0.9s ease-in-out forwards;
  }

  .packet.refused {
    color: var(--foreground);
  }

  .packet.back.refused {
    top: calc(50% + 0.35rem);
    color: var(--destructive);
    opacity: 0;
    animation: back 0.8s ease-in-out 1s forwards;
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

  @keyframes back {
    from {
      left: 100%;
      transform: translateX(-100%);
      opacity: 0;
    }
    15% {
      opacity: 1;
    }
    to {
      left: 0;
      transform: translateX(0);
      opacity: 1;
    }
  }

  @container (max-width: 30rem) {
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

    .packet.back.refused {
      left: auto;
      right: calc(50% + 0.5rem);
      animation-name: up;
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

  @keyframes up {
    from {
      top: calc(100% - 1.2rem);
      opacity: 0;
    }
    to {
      top: 0;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .packet,
    .packet.back.refused,
    .result,
    .enc.unreadable {
      animation-duration: 0.01s;
      animation-delay: 0s;
    }

    .band,
    .key,
    .sam {
      transition: none;
    }
  }
</style>
