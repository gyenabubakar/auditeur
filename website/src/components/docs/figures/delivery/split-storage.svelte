<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * Split storage (packages/core/src/delivery/forward.ts): the entry is written to auditeur_intake in the app's
   * transaction; forward() copies outbox rows to the log database, then deletes them; the sealer runs there.
   */
  type Step = { title: string; note: string; packet?: string };

  const STEPS: Step[] = [
    {
      title: 'Your code opens a transaction on the app database',
      note: 'One transaction cannot reach a second database.',
    },
    {
      title: 'Your code changes the role',
      note: 'Only this transaction can see the new row so far.',
    },
    {
      title: 'audit.log.Event() writes the entry to the outbox',
      note: 'auditeur_intake is in the app database, so the same transaction covers it.',
    },
    {
      title: 'Your code commits',
      note: 'The change and its entry land together. A rollback would drop both.',
    },
    {
      title: 'Later, forward() copies the entry to the log database',
      note: 'Another process. Your request has already returned.',
      packet: '01JF…7Q',
    },
    {
      title: 'Only then it deletes the entry from the outbox',
      note: 'A crash before this copies it again; the log database skips what it has.',
    },
    {
      title: 'The sealer seals it in the log database',
      note: 'Reads, verification and delivery all happen there too.',
    },
  ];

  const COMMIT = 3;
  const COPY = 4;
  const DELETE = 5;
  const SEAL = 6;

  let step = $state(0);

  const current = $derived(STEPS[step]);
  const inTransaction = $derived(step < COMMIT);
</script>

<div class="fig">
  <Steps titles={STEPS.map((s) => s.title)} bind:step>
    <div class="head">
      <p class="count mono">{step + 1}/{STEPS.length}</p>
      <p class="title">{current.title}</p>
      <p class="note">{current.note}</p>
    </div>

    <div class="stage">
      <div class="box db" class:tx={inTransaction}>
        <p class="box-name">
          app database
          <span class="tx-tag mono" class:on={inTransaction}>open transaction</span>
        </p>
        <ul class="tables">
          <li class:new={step === 1}>
            <span class="mono name">members</span>
            <span class="row mono" class:hide={step < 1} class:uncommitted={inTransaction}>usr_lin role 'admin'</span>
          </li>
          <li class:new={step === 2} class:out={step === DELETE}>
            <span class="mono name">auditeur_intake</span>
            <span
              class="row mono"
              class:hide={step < 2 || step > DELETE}
              class:uncommitted={inTransaction}
              class:gone={step === DELETE}>member.role_updated</span
            >
          </li>
        </ul>
      </div>

      <div class="wire" aria-hidden="true">
        <span class="fn mono" class:on={step === COPY || step === DELETE}>forward()</span>
        {#key step}
          {#if current.packet}
            <span class="packet">{current.packet}</span>
          {/if}
        {/key}
      </div>

      <div class="box db">
        <p class="box-name">log database</p>
        <ul class="tables">
          <li class:new={step === COPY}>
            <span class="mono name">auditeur_events</span>
            <span class="row mono" class:hide={step < COPY}>member.role_updated</span>
          </li>
          <li class:new={step === SEAL}>
            <span class="mono name">auditeur_seals</span>
            <span class="row mono sealed" class:hide={step < SEAL}>#4821 9f3c…e1</span>
          </li>
        </ul>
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
    grid-template-columns: minmax(0, 1fr) minmax(5.5rem, 8rem) minmax(0, 1fr);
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

  .box.db.tx {
    border: 1.5px dashed var(--ch-e);
  }

  .box-name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.6rem;
    font-size: 12px;
    font-weight: 500;
  }

  .tx-tag {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--ch-e);
    visibility: hidden;
  }

  .tx-tag.on {
    visibility: visible;
  }

  .tables {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .tables li {
    display: grid;
    gap: 0.1rem;
    margin: 0;
    padding: 0.2rem 0.35rem;
    font-size: 11px;
    transition: background 0.3s;
  }

  .tables li.new {
    background: color-mix(in oklab, var(--ch-e) 16%, transparent);
  }

  .tables li.out {
    background: color-mix(in oklab, var(--destructive) 12%, transparent);
  }

  .name,
  .row {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .name {
    color: var(--muted-foreground);
    font-size: 10.5px;
  }

  .row {
    font-size: 11px;
    color: var(--foreground);
    transition: opacity 0.3s;
  }

  .row.hide {
    visibility: hidden;
  }

  .row.uncommitted {
    color: var(--muted-foreground);
    font-style: italic;
  }

  .row.gone {
    opacity: 0.35;
    text-decoration: line-through;
  }

  .row.sealed {
    color: var(--ch-e);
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
    border-top: 1px dashed var(--border);
  }

  .fn {
    position: absolute;
    left: 50%;
    top: calc(50% + 0.35rem);
    translate: -50% 0;
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .fn.on {
    color: var(--ch-a);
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
    color: var(--ch-a);
    animation: there 1.1s ease-in-out forwards;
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

  @container (max-width: 28rem) {
    .head {
      min-height: 7.6rem;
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
      border-left: 1px dashed var(--border);
    }

    .fn {
      left: auto;
      right: calc(50% + 0.5rem);
      top: calc(50% - 0.6rem);
      translate: none;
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
    .packet {
      animation-duration: 0.01s;
    }

    .tables li,
    .row {
      transition: none;
    }
  }
</style>
