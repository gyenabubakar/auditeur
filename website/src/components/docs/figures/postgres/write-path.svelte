<script lang="ts">
  import Steps from '$components/docs/figures/steps.svelte';

  /*
   * One audit.log.MemberRoleUpdated() on Postgres, step by step (packages/postgres/src/sql/queries/write.sql, keys.sql,
   * seal.sql). No idempotency key is passed, so auditeur_idempotency is not written.
   */
  type Table = 'members' | 'keys' | 'events' | 'refs' | 'subjects' | 'idempotency' | 'pending' | 'seals';
  type Step = {
    title: string;
    note: string;
    packet?: { label: string; back?: string; kind: 'yours' | 'auditeur' };
    reads?: Table[];
    writes?: Table[];
  };

  const TABLES: { id: Table; name: string; row: string }[] = [
    { id: 'members', name: 'members', row: "usr_lin role 'admin'" },
    { id: 'keys', name: 'auditeur_keys', row: '' },
    { id: 'events', name: 'auditeur_events', row: 'member.role_updated' },
    { id: 'refs', name: 'auditeur_subject_refs', row: 'usr_ada, usr_lin' },
    { id: 'subjects', name: 'auditeur_subjects', row: 'usr_lin' },
    { id: 'idempotency', name: 'auditeur_idempotency', row: '' },
    { id: 'pending', name: 'auditeur_pending', row: '01JF…7Q' },
    { id: 'seals', name: 'auditeur_seals', row: '#4821 9f3c…e1' },
  ];

  const STEPS: Step[] = [
    {
      title: 'Your code opens a transaction',
      note: 'Everything until commit is one unit: it all lands, or none of it does.',
      packet: { label: 'begin', kind: 'yours' },
    },
    {
      title: 'Your code changes the role',
      note: 'Only this transaction can see the new row so far.',
      packet: { label: "update members …", kind: 'yours' },
      writes: ['members'],
    },
    {
      title: 'Auditeur builds the entry, in your process',
      note: 'The input is checked, secrets are masked, and Lin’s name and email are encrypted. No query yet.',
    },
    {
      title: 'Query 1: read the data keys',
      note: 'The keys of Ada, Lin and the tenant. A person seen for the first time gets a key in two more queries: a lock, then the insert.',
      packet: { label: 'select keys', back: '3 keys', kind: 'auditeur' },
      reads: ['keys'],
    },
    {
      title: 'Query 2: one insert writes the entry',
      note: 'One statement fills four tables. auditeur_idempotency is written only when you pass an idempotency key.',
      packet: { label: 'insert …', kind: 'auditeur' },
      writes: ['events', 'refs', 'subjects', 'pending'],
    },
    {
      title: 'Your code commits',
      note: 'The role change and the entry become visible at the same moment.',
      packet: { label: 'commit', kind: 'yours' },
    },
    {
      title: 'Later, the sealer links the entry into the chain',
      note: 'Another process, after the commit. Your request has already returned.',
      reads: ['pending'],
      writes: ['seals'],
    },
  ];

  const COMMIT = 5;
  const SEAL = 6;

  let step = $state(0);

  const current = $derived(STEPS[step]);
  const inTransaction = $derived(step < COMMIT);
  const queries = $derived((step >= 3 ? 1 : 0) + (step >= 4 ? 1 : 0));

  function written(id: Table) {
    return STEPS.slice(0, step + 1).some((s) => s.writes?.includes(id)) && !(id === 'pending' && step === SEAL);
  }

</script>

<div class="wp">
<Steps titles={STEPS.map((s) => s.title)} bind:step>
  <div class="head">
    <p class="count">
      <span class="mono">{step + 1}/{STEPS.length}</span>
      <span class="sep"></span>
      queries Auditeur added: <b class="mono">{queries}</b>
    </p>
    <p class="title">{current.title}</p>
    <p class="note">{current.note}</p>
  </div>

  <div class="stage">
    <div class="box app" class:busy={step === 2}>
      <p class="box-name">your app</p>
      <div class="entry" class:show={step >= 2 && step < SEAL}>
        <p class="mono">member.role_updated</p>
        <p><span class="k">actor</span> usr_ada</p>
        <p>
          <span class="k">name</span>
          {#if step >= 2}<span class="enc mono">$enc:k7…</span>{:else}Lin Park{/if}
        </p>
        <p>
          <span class="k">email</span>
          {#if step >= 2}<span class="enc mono">$enc:Qm…</span>{:else}lin@acme.dev{/if}
        </p>
      </div>
      <p class="returned" class:on={step === SEAL}>request done, response sent</p>
    </div>

    <div class="wire" aria-hidden="true">
      {#key step}
        {#if current.packet}
          <span class="packet {current.packet.kind}">{current.packet.label}</span>
          {#if current.packet.back}
            <span class="packet back">{current.packet.back}</span>
          {/if}
        {/if}
      {/key}
    </div>

    <div class="box db" class:tx={inTransaction && step >= 0}>
      <p class="box-name">
        Postgres
        {#if inTransaction}<span class="tx-tag">open transaction</span>{/if}
      </p>
      <ul class="tables">
        {#each TABLES as table (table.id)}
          {@const isWritten = written(table.id)}
          <li
            class:read={current.reads?.includes(table.id)}
            class:new={current.writes?.includes(table.id)}
            class:dim={table.id === 'idempotency' || (table.id === 'seals' && step < SEAL)}
          >
            <span class="mono name">{table.name}</span>
            {#if isWritten && table.row}
              <span class="row mono" class:uncommitted={inTransaction}>{table.row}</span>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="sealer mono" class:on={step === SEAL}>sealer · another process</p>
    </div>
  </div>

</Steps>
</div>

<style>
  .wp {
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
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 11.5px;
    color: var(--muted-foreground);
  }

  .count b {
    color: var(--ch-a);
    font-weight: 500;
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

  .note {
    margin-top: 0.15rem;
    font-size: 12.5px;
    color: var(--muted-foreground);
  }

  .stage {
    display: grid;
    grid-template-columns: minmax(0, 10.5rem) minmax(4.5rem, 1fr) minmax(0, 20rem);
    align-items: center;
  }

  .box {
    border: 1px solid var(--border);
    background: var(--card);
    padding: 0.75rem;
    transition: border-color 0.3s;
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

  .app.busy {
    border-color: var(--ch-r);
  }

  .entry {
    padding: 0.5rem;
    border: 1px dashed var(--border);
    font-size: 11.5px;
    line-height: 1.6;
    opacity: 0.35;
    transition: opacity 0.3s;
  }

  .entry.show {
    opacity: 1;
    border-color: var(--ch-r);
  }

  .k {
    display: inline-block;
    width: 2.6rem;
    color: var(--muted-foreground);
  }

  .enc {
    color: var(--ch-r);
  }

  .returned {
    margin-top: 0.5rem;
    font-size: 11px;
    color: var(--muted-foreground);
    visibility: hidden;
  }

  .returned.on {
    visibility: visible;
  }

  .db {
    border-width: 1.5px;
  }

  .db.tx {
    border: 1.5px dashed var(--ch-e);
  }

  .tx-tag {
    font-family: var(--font-mono);
    font-size: 10.5px;
    font-weight: 400;
    color: var(--ch-e);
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
    grid-template-columns: 9.5rem minmax(0, 1fr);
    align-items: baseline;
    gap: 0.5rem;
    white-space: nowrap;
    margin: 0;
    padding: 0.15rem 0.35rem;
    font-size: 11px;
    transition:
      background 0.3s,
      opacity 0.3s;
  }

  .tables li.dim {
    opacity: 0.4;
  }

  .tables li.read {
    background: color-mix(in oklab, var(--ch-a) 16%, transparent);
  }

  .tables li.new {
    background: color-mix(in oklab, var(--ch-e) 16%, transparent);
  }

  .name,
  .row {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row {
    font-size: 10.5px;
    color: var(--foreground);
  }

  .row.uncommitted {
    color: var(--muted-foreground);
    font-style: italic;
  }

  .sealer {
    margin-top: 0.5rem;
    font-size: 10.5px;
    color: var(--ch-a);
    visibility: hidden;
  }

  .sealer.on {
    visibility: visible;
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
    animation: there 1.1s ease-in-out forwards;
  }

  .packet.yours {
    color: var(--foreground);
  }

  .packet.auditeur {
    color: var(--ch-a);
  }

  .packet.back {
    top: calc(50% + 0.35rem);
    color: var(--ch-a);
    opacity: 0;
    animation: back 1.1s ease-in-out 1.1s forwards;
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

  @container (max-width: 34rem) {
    .stage {
      grid-template-columns: minmax(0, 1fr);
    }

    .wire {
      height: 3.5rem;
      width: 100%;
    }

    .wire::before {
      left: 50%;
      right: auto;
      top: 0;
      bottom: 0;
      border-top: 0;
      border-left: 1px solid var(--border);
    }

    .packet,
    .packet.back {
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
    .packet.back {
      animation-duration: 0.01s;
      animation-delay: 0s;
    }
  }
</style>
