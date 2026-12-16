<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * A checkpoint signs the hash at one sequence, and each hash covers the one before it, so the signature covers the
   * whole chain up to there. Seals after it wait until the next checkpoint: the sealer signs when 1000 entries are
   * unsigned or the oldest has waited 5 minutes (packages/core/src/integrity). #1 is the real first seal of
   * tenant_acme on How it works; the other hashes are made up.
   */
  const LINKS = [
    { sequence: 1, hash: '892a0f01…' },
    { sequence: 2999, hash: 'e7b2d063…' },
    { sequence: 3000, hash: 'c41e07b2…' },
    { sequence: 3001, hash: '1f9a6c38…' },
    { sequence: 3002, hash: 'a3d5e870…' },
  ];

  const STEPS = [
    'The sealer signs one hash: the one at #3000',
    'That hash covers #2999’s, which covers the one before, down to #1',
    'Two more entries are sealed: in the chain, not signed yet',
    'Five minutes later, the next checkpoint signs #3002',
  ];

  let step = $state(0);

  const head = $derived(step === 3 ? 3002 : 3000);
  const checkpoints = $derived(step === 3 ? [3000, 3002] : [3000]);

  function covered(sequence: number) {
    if (step === 0) return sequence === 3000;
    return sequence <= head;
  }

  /* The cover spreads back from the signed hash, one link at a time. */
  function delay(sequence: number) {
    const index = LINKS.findIndex((link) => link.sequence === sequence);
    const from = LINKS.findIndex((link) => link.sequence === head);
    return `${Math.max(0, from - index) * 220}ms`;
  }
</script>

<div class="cc">
  <Steps titles={STEPS} bind:step>
    <div class="head">
      <p class="count mono">{step + 1}/{STEPS.length}</p>
      <p class="title">{STEPS[step]}</p>
    </div>

    <div class="cps">
      {#each checkpoints as sequence (sequence)}
        <span class="cp mono" class:old={sequence !== head}>
          checkpoint #{sequence} · sig_2026_12
        </span>
      {/each}
    </div>

    <ol class="chain mono">
      {#each LINKS as link, index (link.sequence)}
        {#if index === 1}
          <li class="gap" aria-hidden="true">⋯</li>
        {:else if index > 1}
          <li class="conn" class:off={link.sequence > 3000 && step < 2} aria-hidden="true"></li>
        {/if}
        <li
          class="link"
          class:off={link.sequence > 3000 && step < 2}
          class:covered={covered(link.sequence)}
          class:signed={link.sequence === head && step !== 2}
          style:transition-delay={delay(link.sequence)}
        >
          <b>#{link.sequence}</b>
          <small>{link.hash}</small>
          <span class="state">{covered(link.sequence) ? 'signed' : link.sequence > head ? 'not signed' : ' '}</span>
        </li>
      {/each}
    </ol>

    <p class="range mono">
      {#if step === 0}
        signs: <b>c41e07b2…</b>, the hash of #3000
      {:else}
        covers: <b>#1 → #{head}</b>
      {/if}
      <span class="unsigned" class:on={step === 2}>· #3001, #3002 wait for the next one</span>
    </p>
  </Steps>
</div>

<style>
  .cc {
    max-width: 40rem;
    margin: 0 auto;
    container-type: inline-size;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .head {
    min-height: 3.6rem;
    margin-bottom: 0.75rem;
  }

  .count {
    font-size: 11.5px;
    color: var(--muted-foreground);
  }

  .title {
    margin-top: 0.3rem;
    font-weight: 600;
    font-size: 14px;
  }

  .cps {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    min-height: 1.5rem;
    margin-bottom: 0.75rem;
  }

  .cp {
    padding: 0.1rem 0.4rem;
    border: 1px solid var(--ch-r);
    color: var(--ch-r);
    font-size: 10.5px;
    animation: appear 0.5s ease-out;
  }

  .cp.old {
    opacity: 0.55;
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  .chain {
    display: flex;
    align-items: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .chain li {
    margin: 0;
  }

  .link {
    display: grid;
    flex: 1 1 0;
    min-width: 0;
    padding: 0.3rem 0.45rem 0.35rem;
    border: 1px solid var(--border);
    border-top: 3px solid var(--ch-e);
    background: var(--card);
    box-shadow: inset 0 -4px 0 transparent;
    transition:
      box-shadow 0.35s,
      border-color 0.35s,
      opacity 0.4s;
  }

  .link b {
    font-size: 12px;
  }

  .link small,
  .state {
    font-size: 10.5px;
    color: var(--muted-foreground);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .link.covered {
    box-shadow: inset 0 -4px 0 var(--ch-r);
  }

  .link.covered .state {
    color: var(--ch-r);
  }

  .link.signed {
    border-color: var(--ch-r);
    border-top-color: var(--ch-e);
  }

  .link.off,
  .conn.off {
    opacity: 0;
    visibility: hidden;
  }

  .conn {
    flex: 0 0 0.7rem;
    border-top: 1.5px solid var(--ch-e);
    transition: opacity 0.4s;
  }

  .gap {
    flex: 0 0 1.6rem;
    text-align: center;
    color: var(--muted-foreground);
  }

  .range {
    margin-top: 0.75rem;
    font-size: 11px;
    color: var(--muted-foreground);
  }

  .range b {
    font-weight: 500;
    color: var(--ch-r);
  }

  .unsigned {
    visibility: hidden;
  }

  .unsigned.on {
    visibility: visible;
  }

  @container (max-width: 28rem) {
    .head {
      min-height: 5.4rem;
    }

    .chain {
      flex-direction: column;
      align-items: stretch;
      max-width: 15rem;
      margin: 0 auto;
    }

    .link {
      grid-template-columns: 3.5rem minmax(0, 1fr) auto;
      align-items: baseline;
      gap: 0.4rem;
      border-top-width: 1px;
      border-left: 3px solid var(--ch-e);
      box-shadow: inset -4px 0 0 transparent;
    }

    .link.covered {
      box-shadow: inset -4px 0 0 var(--ch-r);
    }

    .link.signed {
      border-left-color: var(--ch-e);
    }

    .conn {
      flex-basis: 0.7rem;
      border-top: 0;
      border-left: 1.5px solid var(--ch-e);
      margin-left: 1.5rem;
    }

    .gap {
      flex-basis: 1.4rem;
      text-align: left;
      padding-left: 1.1rem;
    }

    .state {
      padding-right: 0.4rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .link,
    .conn {
      transition: none;
    }

    .cp {
      animation: none;
    }
  }
</style>
