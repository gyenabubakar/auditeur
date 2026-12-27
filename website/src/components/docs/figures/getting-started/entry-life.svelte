<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * Ada makes Lin an admin, and the entry goes from her transaction to a locked copy in S3. The sequence, hashes,
   * key id and object key match the entry and checkpoint shown on the How it works page; the S3 key is the one
   * s3Anchor writes (packages/core/src/integrity/anchors/s3.ts).
   */
  const STEPS = [
    { title: 'Ada’s request writes the role change and the entry, in one transaction', where: 'in Ada’s request' },
    { title: 'Commit: the change and the entry are saved together', where: 'in Ada’s request' },
    { title: 'The sealer links the entry into Acme’s chain as #4821', where: 'the sealer, a moment later' },
    { title: 'The sealer signs a checkpoint at #4821', where: 'the sealer' },
    { title: 'The checkpoint is copied to S3, where nobody can change it', where: 'the sealer' },
  ];

  const COMMIT = 1;
  const SEAL = 2;
  const SIGN = 3;
  const ANCHOR = 4;

  let step = $state(0);

  const open = $derived(step < COMMIT);
  const shields = $derived([
    { label: 'chained', on: step >= SEAL, tone: 'e' },
    { label: 'signed', on: step >= SIGN, tone: 'r' },
    { label: 'copied out', on: step >= ANCHOR, tone: 'a' },
  ]);
</script>

<div class="el">
  <Steps titles={STEPS.map((s) => s.title)} bind:step>
    <div class="head">
      <p class="count">
        <span class="mono">{step + 1}/{STEPS.length}</span>
        <span class="sep"></span>
        {STEPS[step]!.where}
      </p>
      <p class="title">{STEPS[step]!.title}</p>
      <p class="shields">
        {#each shields as shield (shield.label)}
          <span class="shield {shield.tone}" class:on={shield.on}>{shield.label}</span>
        {/each}
      </p>
    </div>

    <div class="stage">
      <div class="box app" class:busy={step === 0}>
        <p class="box-name">Ada’s request</p>
        <p class="call mono">update members<br />audit.log.Event(&#123; tx, … &#125;)<br /><span class:later={step < COMMIT}>commit</span></p>
        <p class="done" class:on={step >= COMMIT}>response sent</p>
      </div>

      <div class="wire" aria-hidden="true">
        {#key step}
          {#if step <= COMMIT}<span class="packet"></span>{/if}
        {/key}
      </div>

      <div class="box db" class:tx={open}>
        <p class="box-name">
          Your database
          <span class="tag" class:tx-tag={open} class:on={step !== COMMIT}>{open ? 'open transaction' : 'sealer'}</span>
        </p>

        <ul class="rows mono">
          <li>
            <span class="name">members</span>
            <span class:uncommitted={open}>usr_lin admin</span>
          </li>
          <li>
            <span class="name">auditeur_events</span>
            <span class:uncommitted={open}>seal: {step >= SEAL ? '#4821' : 'null'}</span>
          </li>
        </ul>

        <div class="chain mono">
          <span class="more">…</span>
          <span class="link">#4820<small>41d08ac9…</small></span>
          <span class="arrow" class:on={step >= SEAL}></span>
          <span class="link" class:pending={step < SEAL}>
            #4821<small>{step >= SEAL ? '9f3c51e0…' : 'not sealed'}</small>
          </span>
        </div>

        <div class="cp-slot">
          <span class="cp mono" class:on={step >= SIGN}>checkpoint #4821<small>sig_2026_12</small></span>
        </div>
      </div>

      <div class="wire" aria-hidden="true">
        {#key step}
          {#if step === ANCHOR}<span class="packet copy"></span>{/if}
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
        <p class="object mono" class:on={step >= ANCHOR}>
          auditeur/<br />tenant_acme/<br />0…04821.json
        </p>
      </div>
    </div>
  </Steps>
</div>

<style>
  .el {
    max-width: 46rem;
    margin: 0 auto;
    container-type: inline-size;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .head {
    min-height: 5.4rem;
    margin-bottom: 1rem;
  }

  .count {
    display: flex;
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

  .shields {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.45rem;
  }

  .shield {
    padding: 0.05rem 0.4rem;
    border: 1px dashed var(--border);
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--muted-foreground);
    transition:
      color 0.3s,
      border-color 0.3s;
  }

  .shield.on {
    border-style: solid;
  }

  .shield.on.e {
    color: var(--ch-e);
    border-color: var(--ch-e);
  }

  .shield.on.r {
    color: var(--ch-r);
    border-color: var(--ch-r);
  }

  .shield.on.a {
    color: var(--ch-a);
    border-color: var(--ch-a);
  }

  .stage {
    display: grid;
    grid-template-columns: minmax(0, 8rem) minmax(1.5rem, 1fr) minmax(0, 16rem) minmax(1.5rem, 1fr) minmax(0, 7rem);
    align-items: center;
  }

  .box {
    border: 1px solid var(--border);
    background: var(--card);
    padding: 0.6rem;
    transition: border-color 0.3s;
  }

  .box-name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.55rem;
    font-size: 12px;
    font-weight: 500;
  }

  .app.busy {
    border-color: var(--ch-r);
  }

  .call {
    font-size: 10.5px;
    line-height: 1.5;
  }

  .later {
    color: var(--muted-foreground);
    opacity: 0.5;
  }

  .done {
    margin-top: 0.5rem;
    font-size: 11px;
    color: var(--muted-foreground);
    visibility: hidden;
  }

  .done.on,
  .tag.on {
    visibility: visible;
  }

  .cp,
  .object {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 0.5s,
      visibility 0.5s;
  }

  .cp.on,
  .object.on {
    opacity: 1;
    visibility: visible;
  }

  .db {
    border-width: 1.5px;
  }

  .db.tx {
    border: 1.5px dashed var(--ch-e);
  }

  .tag {
    font-family: var(--font-mono);
    font-size: 10.5px;
    font-weight: 400;
    color: var(--ch-a);
    visibility: hidden;
  }

  .tag.tx-tag {
    color: var(--ch-e);
  }

  .rows {
    display: grid;
    gap: 0.15rem;
    margin: 0 0 0.6rem;
    padding: 0;
    list-style: none;
    font-size: 10.5px;
  }

  .rows li {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    gap: 0.4rem;
    margin: 0;
    white-space: nowrap;
  }

  .name {
    color: var(--muted-foreground);
  }

  .uncommitted {
    color: var(--muted-foreground);
    font-style: italic;
  }

  .chain {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 11px;
  }

  .more {
    color: var(--muted-foreground);
  }

  .link {
    display: grid;
    padding: 0.2rem 0.4rem;
    border: 1px solid var(--border);
    border-top: 3px solid var(--ch-e);
    background: var(--background);
    font-weight: 600;
    transition:
      border-color 0.3s,
      opacity 0.3s;
  }

  .link small {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--muted-foreground);
  }

  .link.pending {
    border: 1px dashed var(--muted-foreground);
    opacity: 0.6;
  }

  .arrow {
    position: relative;
    width: 1rem;
    border-top: 1.5px dashed var(--border);
  }

  .arrow.on {
    border-top: 1.5px solid var(--ch-e);
  }

  .cp small {
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .cp-slot {
    min-height: 2.6rem;
    margin-top: 0.6rem;
  }

  .cp {
    display: inline-grid;
    padding: 0.1rem 0.4rem;
    border: 1px solid var(--ch-r);
    color: var(--ch-r);
    font-size: 10.5px;
  }

  .anchor {
    border: 1.5px solid var(--ch-a);
  }

  .anchor .box-name {
    color: var(--ch-a);
  }

  .lock {
    width: 0.7rem;
    height: 0.8rem;
  }

  .object {
    padding: 0.2rem 0.35rem;
    border: 1px solid var(--ch-r);
    font-size: 10.5px;
    line-height: 1.4;
    overflow-wrap: anywhere;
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
    background: var(--foreground);
    animation: there 1.1s ease-in-out infinite;
  }

  .packet.copy {
    background: var(--ch-r);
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

  @container (max-width: 31rem) {
    .head {
      min-height: 7.2rem;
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

    .object br,
    .call br {
      display: none;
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

  @media (prefers-reduced-motion: reduce) {
    .packet {
      animation: none;
      left: calc(50% - 4px);
      top: calc(50% - 4px);
    }

    .cp,
    .object {
      transition: none;
    }
  }
</style>
