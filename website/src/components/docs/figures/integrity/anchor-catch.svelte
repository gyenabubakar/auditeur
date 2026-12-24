<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * Someone with the database and the signing key rewrites tenant_acme's chain from #1500 and signs new checkpoints.
   * Without anchors verify() finds nothing; with them it compares each checkpoint with the S3 copy and reports
   * anchor_disagrees (checkListedAnchor in packages/core/src/integrity/verify.ts). s3Anchor reads the oldest version
   * of each object, the one Object Lock keeps. The hash at #3000 matches the Signing checkpoints figure.
   */
  const STEPS = [
    { title: 'The sealer copies each checkpoint to S3 as soon as it signs it', call: 'verify()' },
    { title: 'Someone with the database rewrites the chain from #1500', call: 'verify()' },
    { title: 'With the stolen key, they sign new checkpoints that fit the new chain', call: 'verify()' },
    { title: 'verify({ anchors: true }) reads the copies in S3, which nobody could change', call: 'verify({ anchors: true })' },
  ];

  const REWRITE = 1;
  const RESIGN = 2;
  const COMPARE = 3;

  const LINKS = [
    { sequence: 1000, hash: '3b7d91e2…', rewritten: null },
    { sequence: 1500, hash: 'd2a6f3b9…', rewritten: '77c1e5a0…' },
    { sequence: 2000, hash: '6e0f4ac1…', rewritten: 'b81d2f6e…' },
    { sequence: 3000, hash: 'c41e07b2…', rewritten: '4a9c03d7…' },
  ];

  const SIGNED = LINKS.filter((link) => link.sequence !== 1500);

  let step = $state(0);

  function chainHash(link: (typeof LINKS)[number]) {
    return step >= REWRITE && link.rewritten !== null ? link.rewritten : link.hash;
  }

  function dbCheckpoint(link: (typeof LINKS)[number]) {
    return step >= RESIGN && link.rewritten !== null ? link.rewritten : link.hash;
  }

  const problems = $derived.by(() => {
    if (step === REWRITE) {
      return SIGNED.filter((link) => link.rewritten !== null).map(
        (link) => `{ kind: 'checkpoint_mismatch', sequence: ${link.sequence} }`,
      );
    }

    if (step === COMPARE) {
      return SIGNED.filter((link) => link.rewritten !== null).map(
        (link) => `{ kind: 'anchor_disagrees', anchor: 's3', sequence: ${link.sequence} }`,
      );
    }

    return [];
  });
</script>

<div class="ac">
  <Steps titles={STEPS.map((s) => s.title)} bind:step>
    <div class="head">
      <p class="count mono">{step + 1}/{STEPS.length}</p>
      <p class="title">{STEPS[step]!.title}</p>
    </div>

    <div class="stage">
      <div class="box db">
        <p class="box-name">Your database <span class="who mono" class:on={step >= REWRITE}>rewritten</span></p>

        <p class="label mono">auditeur_seals</p>
        <ol class="chain mono">
          {#each LINKS as link, index (link.sequence)}
            {#if index > 0}<li class="gap" aria-hidden="true">⋯</li>{/if}
            <li class="link" class:edited={step >= REWRITE && link.rewritten !== null}>
              <b>#{link.sequence}</b>
              {#key chainHash(link)}<small class:v={chainHash(link) !== link.hash}>{chainHash(link)}</small>{/key}
            </li>
          {/each}
        </ol>

        <p class="label mono">auditeur_checkpoints</p>
        <ul class="cps mono">
          {#each SIGNED as link (link.sequence)}
            <li
              class="cp"
              class:bad={(step === REWRITE && link.rewritten !== null) ||
                (step === COMPARE && link.rewritten !== null)}
            >
              <span>#{link.sequence}</span>
              {#key dbCheckpoint(link)}<span class:v={dbCheckpoint(link) !== link.hash}>{dbCheckpoint(link)}</span>{/key}
            </li>
          {/each}
        </ul>
      </div>

      <div class="wire" aria-hidden="true">
        {#key step}
          {#if step === 0}<span class="packet"></span>{/if}
          {#if step === COMPARE}<span class="packet back"></span>{/if}
        {/key}
      </div>

      <div class="box anchor">
        <p class="box-name">
          <svg class="lock" viewBox="0 0 12 14" aria-hidden="true">
            <rect x="1" y="6" width="10" height="7.5" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M3.5 6V4a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.4" />
          </svg>
          S3 · Object Lock
        </p>
        <p class="label mono">auditeur/tenant_acme/</p>
        <ul class="cps mono">
          {#each SIGNED as link (link.sequence)}
            <li class="cp" class:bad={step === COMPARE && link.rewritten !== null}>
              <span>#{link.sequence}</span>
              <span>{link.hash}</span>
            </li>
          {/each}
        </ul>
      </div>
    </div>

    <div class="verify mono" aria-live="polite">
      <p class="call">await audit.{STEPS[step]!.call}</p>
      {#if problems.length === 0}
        <p class="ok">problems: []</p>
      {:else}
        {#each problems as problem (problem)}
          <p class="problem">{problem}</p>
        {/each}
      {/if}
    </div>
  </Steps>
</div>

<style>
  .ac {
    max-width: 44rem;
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

  .stage {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(2.25rem, 0.25fr) minmax(0, 1fr);
    align-items: center;
  }

  .box {
    border: 1.5px solid var(--border);
    background: var(--card);
    padding: 0.7rem;
  }

  .box-name {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.55rem;
    font-size: 12px;
    font-weight: 500;
  }

  .who {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--destructive);
    visibility: hidden;
  }

  .who.on {
    visibility: visible;
  }

  .label {
    margin: 0.5rem 0 0.25rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .box-name + .label {
    margin-top: 0;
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
    padding: 0.2rem 0.35rem;
    border: 1px solid var(--border);
    border-top: 3px solid var(--ch-e);
    background: var(--background);
  }

  .link b {
    font-size: 11px;
  }

  .link small {
    font-size: 10.5px;
    color: var(--muted-foreground);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .link.edited small {
    color: var(--destructive);
    text-decoration: underline dotted;
  }

  .gap {
    flex: 0 0 1rem;
    text-align: center;
    color: var(--muted-foreground);
  }

  .cps {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .cp {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    padding: 0.1rem 0.4rem;
    border: 1px solid var(--ch-r);
    color: var(--ch-r);
    font-size: 10.5px;
    transition:
      color 0.3s,
      border-color 0.3s;
  }

  .cp.bad {
    border-color: var(--destructive);
    color: var(--destructive);
  }

  .anchor {
    border-color: var(--ch-a);
  }

  .anchor .box-name {
    color: var(--ch-a);
  }

  .lock {
    width: 0.7rem;
    height: 0.8rem;
  }

  .v {
    text-decoration: underline dotted;
    animation: flash 0.9s ease-out;
  }

  @keyframes flash {
    from {
      background: color-mix(in oklab, var(--destructive) 30%, transparent);
    }
    to {
      background: transparent;
    }
  }

  .wire {
    position: relative;
    height: 3.5rem;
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
    top: calc(50% - 4px);
    left: 0;
    width: 8px;
    height: 8px;
    background: var(--ch-r);
    animation: there 1.1s ease-in-out infinite;
  }

  .packet.back {
    background: var(--ch-a);
    animation-name: back;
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

  .verify {
    min-height: 4.6rem;
    margin-top: 1rem;
    padding: 0.55rem 0.75rem;
    border: 1px solid var(--border);
    background: var(--card);
    font-size: 11px;
    line-height: 1.6;
  }

  .call {
    color: var(--muted-foreground);
  }

  .ok {
    color: var(--ch-e);
  }

  .problem {
    color: var(--destructive);
    overflow-wrap: anywhere;
  }

  @container (max-width: 29rem) {
    .head {
      min-height: 5.4rem;
    }

    .stage {
      grid-template-columns: minmax(0, 1fr);
      max-width: 20rem;
      margin: 0 auto;
    }

    .wire {
      height: 3rem;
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
      left: calc(50% - 4px);
      transform: none;
      animation-name: down;
    }

    .packet.back {
      animation-name: up;
    }
  }

  @keyframes down {
    from {
      top: 0;
      opacity: 0;
    }
    to {
      top: calc(100% - 8px);
      opacity: 1;
    }
  }

  @keyframes up {
    from {
      top: calc(100% - 8px);
      opacity: 0;
    }
    to {
      top: 0;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .packet {
      animation: none;
      left: calc(50% - 4px);
      top: calc(50% - 4px);
    }

    .v {
      animation: none;
    }
  }
</style>
