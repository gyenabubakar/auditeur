<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * A password change through the better-auth plugin (packages/core/src/integrations/better-auth/core.ts): the
   * /change-password after hook writes auth.password_changed only after better-auth's own transaction committed.
   */
  type Packet = { wire: 1 | 2; label: string; dir: 'there' | 'back'; kind: 'plain' | 'auditeur' | 'fail' };
  type Step = { title: string; note: string; packet?: Packet; active?: 'better-auth' | 'auditeur' };

  const STEPS: Step[] = [
    {
      title: 'The browser asks to change the password',
      note: 'Sam types the current password and a new one.',
      packet: { wire: 1, label: 'POST', dir: 'there', kind: 'plain' },
    },
    {
      title: 'better-auth saves it, in its own transaction',
      note: 'Auditeur has no part in this transaction.',
      packet: { wire: 2, label: 'update', dir: 'there', kind: 'plain' },
      active: 'better-auth',
    },
    {
      title: 'better-auth commits',
      note: 'The new password is saved. Nothing can undo that now.',
      packet: { wire: 2, label: 'commit', dir: 'there', kind: 'plain' },
      active: 'better-auth',
    },
    {
      title: 'Then the plugin writes the entry in a second one',
      note: 'better-auth runs after hooks only once its own transaction has committed.',
      packet: { wire: 2, label: 'insert', dir: 'there', kind: 'auditeur' },
      active: 'auditeur',
    },
    {
      title: 'That write fails',
      note: 'The database is down, the input is invalid, or your tenantId function throws.',
      packet: { wire: 2, label: 'error', dir: 'back', kind: 'fail' },
      active: 'auditeur',
    },
    {
      title: 'The browser gets HTTP 500',
      note: 'Yet the new password is saved. Only the entry is missing.',
      packet: { wire: 1, label: '500', dir: 'back', kind: 'fail' },
    },
  ];

  const COMMIT = 2;
  const INSERT = 3;
  const FAIL = 4;
  const ANSWER = 5;

  let step = $state(0);

  const current = $derived(STEPS[step]);
</script>

<div class="fig">
  <Steps titles={STEPS.map((s) => s.title)} bind:step>
    <div class="head">
      <p class="count mono">{step + 1}/{STEPS.length}</p>
      <p class="title">{current.title}</p>
      <p class="note">{current.note}</p>
    </div>

    <div class="stage">
      <div class="box browser" class:fail={step === ANSWER}>
        <p class="box-name">browser <span class="status mono" class:show={step === ANSWER}>HTTP 500</span></p>
      </div>

      <div class="wire w1" aria-hidden="true">
        {#key step}
          {#if current.packet?.wire === 1}
            <span class="packet {current.packet.dir} {current.packet.kind}">{current.packet.label}</span>
          {/if}
        {/key}
      </div>

      <div class="box app">
        <p class="box-name">your app</p>
        <p class="part mono" class:on={current.active === 'better-auth'}>better-auth</p>
        <p class="part mono" class:on={current.active === 'auditeur'} class:fail={step === FAIL}>auditeur() hook</p>
      </div>

      <div class="wire w2" aria-hidden="true">
        {#key step}
          {#if current.packet?.wire === 2}
            <span class="packet {current.packet.dir} {current.packet.kind}">{current.packet.label}</span>
          {/if}
        {/key}
      </div>

      <div class="box db">
        <p class="box-name">Your database</p>
        <div class="tx" class:open={step === 1} class:done={step >= COMMIT} class:idle={step < 1}>
          <p class="tx-tag mono">transaction 1 · better-auth</p>
          <p class="row mono">
            <span class="name">account</span>
            <span class:hide={step < 1} class:uncommitted={step < COMMIT} class:saved={step >= COMMIT}
              >password = '4f1a…:9c0e…'</span
            >
          </p>
        </div>
        <div
          class="tx"
          class:open={step === INSERT}
          class:failed={step >= FAIL}
          class:idle={step < INSERT}
        >
          <p class="tx-tag mono">
            transaction 2 · Auditeur <span class="rb" class:show={step >= FAIL}>rolled back</span>
          </p>
          <p class="row mono">
            <span class="name">auditeur_events</span>
            <span class:hide={step < INSERT} class:uncommitted={step === INSERT} class:gone={step >= FAIL}
              >auth.password_changed</span
            >
          </p>
        </div>
      </div>
    </div>
  </Steps>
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
    min-height: 5.25rem;
    margin-bottom: 1rem;
  }

  .count {
    font-size: 11.5px;
    color: var(--muted-foreground);
  }

  .title {
    margin-top: 0.4rem;
    font-weight: 600;
    font-size: 14px;
  }

  .note {
    margin-top: 0.15rem;
    font-size: 12.5px;
    color: var(--muted-foreground);
  }

  .stage {
    display: grid;
    grid-template-columns: minmax(0, 9.5rem) minmax(5rem, 1fr) minmax(0, 14rem);
    grid-template-areas:
      'browser . db'
      'w1 . db'
      'app w2 db';
    align-items: center;
  }

  .browser {
    grid-area: browser;
  }

  .app {
    grid-area: app;
  }

  .db {
    grid-area: db;
  }

  .w1 {
    grid-area: w1;
  }

  .w2 {
    grid-area: w2;
  }

  .browser .box-name {
    display: flex;
    justify-content: space-between;
    margin: 0;
  }

  .box {
    border: 1px solid var(--border);
    background: var(--card);
    padding: 0.75rem;
    transition: border-color 0.3s;
  }

  .box.db {
    border-width: 1.5px;
  }

  .box.fail {
    border-color: var(--destructive);
  }

  .box-name {
    margin-bottom: 0.6rem;
    font-size: 12px;
    font-weight: 500;
  }

  .status {
    font-size: 11px;
    color: var(--destructive);
    visibility: hidden;
  }

  .status.show {
    visibility: visible;
  }

  .part {
    margin-top: 0.25rem;
    padding: 0.1rem 0.35rem;
    border: 1px solid var(--border);
    font-size: 10.5px;
    color: var(--muted-foreground);
    transition:
      border-color 0.3s,
      color 0.3s;
  }

  .part.on {
    border-color: var(--foreground);
    color: var(--foreground);
  }

  .part.on.fail {
    border-color: var(--destructive);
    color: var(--destructive);
  }

  .tx {
    padding: 0.35rem 0.45rem;
    border: 1.5px solid var(--border);
    transition: border-color 0.3s;
  }

  .tx + .tx {
    margin-top: 0.4rem;
  }

  .tx.idle {
    border-style: dashed;
  }

  .tx.open {
    border: 1.5px dashed var(--ch-e);
  }

  .tx.done {
    border-color: var(--ch-e);
  }

  .tx.failed {
    border: 1.5px dashed var(--destructive);
  }

  .tx-tag {
    margin-bottom: 0.2rem;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .rb {
    color: var(--destructive);
    visibility: hidden;
  }

  .rb.show {
    visibility: visible;
  }

  .row {
    display: grid;
    font-size: 11px;
  }

  .row span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    transition: opacity 0.3s;
  }

  .name {
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .hide {
    visibility: hidden;
  }

  .uncommitted {
    color: var(--muted-foreground);
    font-style: italic;
  }

  .saved {
    color: var(--ch-e);
  }

  .gone {
    opacity: 0.35;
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
    animation: there 1.1s ease-in-out forwards;
  }

  .packet.back {
    top: calc(50% + 0.35rem);
    animation-name: back;
  }

  .packet.plain {
    color: var(--foreground);
  }

  .packet.auditeur {
    color: var(--ch-a);
  }

  .packet.fail {
    color: var(--destructive);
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

  .w1 {
    height: 3rem;
  }

  .w1::before {
    left: 50%;
    right: auto;
    top: 0;
    bottom: 0;
    border-top: 0;
    border-left: 1px solid var(--border);
  }

  .w1 .packet {
    left: calc(50% + 0.5rem);
    transform: none;
    animation-name: down;
  }

  .w1 .packet.back {
    left: auto;
    right: calc(50% + 0.5rem);
    animation-name: up;
  }

  @container (max-width: 28rem) {
    .head {
      min-height: 7.6rem;
    }

    .stage {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'browser' 'w1' 'app' 'w2' 'db';
    }

    .w2 {
      height: 3rem;
    }

    .w2::before {
      left: 50%;
      right: auto;
      top: 0;
      bottom: 0;
      border-top: 0;
      border-left: 1px solid var(--border);
    }

    .w2 .packet {
      left: calc(50% + 0.5rem);
      transform: none;
      animation-name: down;
    }

    .w2 .packet.back {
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
    .packet {
      animation-duration: 0.01s;
    }

    .box,
    .part,
    .tx,
    .row span {
      transition: none;
    }
  }
</style>
