<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * One stream of tenant_acme, two deliver() runs (packages/core/src/delivery/worker.ts, deliverStream): the first
   * send fails, so the cursor stays; the second is accepted, and only then the cursor moves.
   */
  type Packet = { label: string; dir: 'there' | 'back'; kind: 'send' | 'ok' | 'fail' };
  type Step = { title: string; note: string; packet?: Packet };

  const STEPS: Step[] = [
    {
      title: 'The cursor is at 1203',
      note: 'Everything up to it was sent. 1207 is not sealed yet, so no stream can see it.',
    },
    {
      title: 'deliver() reads the sealed entries after the cursor',
      note: 'There is no queue: the stream reads the log itself.',
    },
    {
      title: 'It sends them as one batch',
      note: 'The cursor has not moved.',
      packet: { label: '1204–1206', dir: 'there', kind: 'send' },
    },
    {
      title: 'The webhook answers 500',
      note: 'The cursor stays at 1203.',
      packet: { label: '500', dir: 'back', kind: 'fail' },
    },
    {
      title: 'A later run sends the same batch again',
      note: 'It starts from the cursor, which still says 1203.',
      packet: { label: '1204–1206', dir: 'there', kind: 'send' },
    },
    {
      title: 'This time it answers 200',
      note: 'The webhook has the batch. Had it already stored it, it would now have it twice.',
      packet: { label: '200', dir: 'back', kind: 'ok' },
    },
    {
      title: 'Only now the cursor moves to 1206',
      note: '1207 was sealed meanwhile. The next run starts there.',
    },
  ];

  const ENTRIES = [1201, 1202, 1203, 1204, 1205, 1206, 1207, 1208];
  const MOVED = 6;
  const ACCEPTED = 5;

  let step = $state(0);

  const current = $derived(STEPS[step]);
  const cursor = $derived(step >= MOVED ? 1206 : 1203);
  const sealedUpTo = $derived(step >= MOVED ? 1207 : 1206);
  const received = $derived(step >= ACCEPTED ? 1206 : 1203);

  function inBatch(seq: number) {
    return step >= 1 && step < MOVED && seq >= 1204 && seq <= 1206;
  }
</script>

<div class="fig">
  <Steps titles={STEPS.map((s) => s.title)} bind:step>
    <div class="head">
      <p class="count mono">{step + 1}/{STEPS.length}</p>
      <p class="title">{current.title}</p>
      <p class="note">{current.note}</p>
    </div>

    <div class="stage">
      <div class="box db">
        <p class="box-name">log database <span class="tag mono">tenant_acme</span></p>
        <div class="track">
          {#each ENTRIES as seq (seq)}
            <span
              class="cell mono"
              class:sealed={seq <= sealedUpTo}
              class:sent={seq <= cursor}
              class:read={inBatch(seq)}>{seq}</span
            >
          {/each}
        </div>
        <div class="cursor-row">
          <span class="cursor mono" style:--at={ENTRIES.indexOf(cursor) + 1}>cursor</span>
        </div>
        <p class="stored mono">auditeur_streams.cursor = <b>{cursor}</b></p>
      </div>

      <div class="wire" aria-hidden="true">
        {#key step}
          {#if current.packet}
            <span class="packet {current.packet.dir} {current.packet.kind}">{current.packet.label}</span>
          {/if}
        {/key}
      </div>

      <div class="box dest" class:fail={step === 3} class:ok={step === ACCEPTED}>
        <p class="box-name">Acme's webhook</p>
        <div class="got">
          {#each ENTRIES.slice(0, 6) as seq (seq)}
            <span class="chip mono" class:hide={seq > received} class:fresh={step === ACCEPTED && seq > 1203}
              >{seq}</span
            >
          {/each}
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
    grid-template-columns: minmax(0, 19rem) minmax(4rem, 1fr) minmax(0, 8.5rem);
    align-items: center;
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

  .box.ok {
    border-color: var(--ch-e);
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

  .tag {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--muted-foreground);
  }

  .track,
  .cursor-row {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 0.25rem;
  }

  .cell {
    padding: 0.4rem 0;
    border: 1px dashed var(--border);
    font-size: 10.5px;
    text-align: center;
    color: var(--muted-foreground);
    transition:
      background 0.3s,
      border-color 0.3s,
      color 0.3s;
  }

  .cell.sealed {
    border: 1px solid var(--ch-e);
    color: var(--foreground);
  }

  .cell.sent {
    color: var(--muted-foreground);
    background: var(--muted);
    border-color: color-mix(in oklab, var(--ch-e) 35%, var(--border));
  }

  .cell.read {
    background: color-mix(in oklab, var(--ch-a) 18%, transparent);
  }

  .cursor-row {
    position: relative;
    height: 1.6rem;
  }

  .cursor {
    position: absolute;
    top: 0.2rem;
    left: calc(var(--at) * 100% / 8);
    translate: -50% 0;
    padding-top: 0.55rem;
    font-size: 10.5px;
    color: var(--ch-e);
    transition: left 0.6s ease-in-out;
  }

  .cursor::before {
    content: '';
    position: absolute;
    top: -0.2rem;
    left: 50%;
    height: 0.65rem;
    border-left: 1.5px solid var(--ch-e);
  }

  .stored {
    font-size: 10.5px;
    color: var(--muted-foreground);
  }

  .stored b {
    color: var(--ch-e);
    font-weight: 500;
  }

  .got {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.25rem;
  }

  .chip {
    padding: 0.05rem 0.2rem;
    border: 1px solid var(--border);
    font-size: 10.5px;
    text-align: center;
    color: var(--muted-foreground);
  }

  .chip.hide {
    visibility: hidden;
  }

  .chip.fresh {
    border-color: var(--ch-e);
    color: var(--foreground);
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

  .packet.send {
    color: var(--ch-a);
  }

  .packet.ok {
    color: var(--ch-e);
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

  @container (max-width: 30rem) {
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
      border-left: 1px solid var(--border);
    }

    .packet {
      left: calc(50% + 0.5rem);
      transform: none;
      animation-name: down;
    }

    .packet.back {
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
    .cursor,
    .cell {
      animation-duration: 0.01s;
      transition: none;
    }
  }
</style>
