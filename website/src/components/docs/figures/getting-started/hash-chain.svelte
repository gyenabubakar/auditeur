<script lang="ts">
  /*
   * The first three seals of tenant_acme, and what verify() reports while someone edits #2 and tries to hide it.
   * Every hash is real: SHA-256 of the canonical body, and sealHash() over { format: 1, tenantId, sequence,
   * eventId, recordedAt, bodyHash, prevHash } (packages/core/src/seal-hash.ts). #1 is the first vector of
   * spec/vectors/seal-v1.json and #3 has the body of its third; #2 is Lin's role change, made the same way. The
   * checks and their order are those of ChainWalker in packages/core/src/integrity/walk.ts.
   */
  type Link = {
    sequence: number;
    eventId: string;
    action: string;
    fact: string;
    /** What the stored body hashes to now. */
    bodyHashNow: string;
    bodyHash: string;
    prevHash: string | null;
    hash: string;
    /** What sealHash() gives for the stored fields. */
    hashNow: string;
  };

  const H = {
    body1: 'bf282273cde2b2b3652b08ae73bbfd5482d2638e2b6f69b54db0cff7634c612f',
    seal1: '892a0f0157ac486a1dbeebfb6b5c4045b2b5decb8b947604c9fb63d85525d870',
    body2: '0a96fe13286c7fdc79ac78d02320e39213c2f2452b5ab3dd52ea39c02c634bda',
    seal2: '02975730c3d8b07c23881415c6095185ccb3ae83e02ae2c0e93567bfb9e47766',
    body2Edited: '9fa8ea1737986b1bf92b93ec969ee98fff4a0254471c4c8780c8d9e9e46b62b6',
    seal2Edited: 'a5bd2de9c9172714b904450fde840e9a116eea4ab3a11c2b4918554ded46d862',
    body3: '593b2c1c6847efd3d81a9d84b46ca1e8b48011391a4ae3e4771fc32561166868',
    seal3: '79c52037115167d5744d64e5b0e04c4e87f8bd86aeb135b4c8a8252c6a727b76',
    seal3Rewritten: '9e542768474edc9d63e6aea81e26ac297891155bf80b4032725b2cd04b6db3ca',
  };

  const STAGES = [
    { title: 'Each hash covers its entry and the hash before it.', button: "Edit #2: make Lin an admin" },
    { title: 'Someone changed Lin’s role in #2. The body no longer hashes to its bodyHash.', button: 'Hide it: update bodyHash' },
    { title: 'bodyHash matches again, but #2’s hash was computed from the old one.', button: 'Hide it: compute #2’s hash again' },
    { title: '#2 has a new hash, and #3 still points at the old one.', button: 'Hide it: rewrite #3 too' },
    { title: 'Every hash from #2 on is new, and verify() finds nothing. Only a signed checkpoint of the old head catches this.', button: 'Chain rewritten' },
  ];

  function linksAt(stage: number): Link[] {
    const edited = stage >= 1;
    const bodyHash2 = stage >= 2 ? H.body2Edited : H.body2;
    const hash2 = stage >= 3 ? H.seal2Edited : H.seal2;
    const prev3 = stage >= 4 ? H.seal2Edited : H.seal2;

    return [
      {
        sequence: 1,
        eventId: '01JF6Z3M4K7Q8R9S0T1V2W3X4Y',
        action: 'member.role_updated',
        fact: 'allowed',
        bodyHashNow: H.body1,
        bodyHash: H.body1,
        prevHash: null,
        hash: H.seal1,
        hashNow: H.seal1,
      },
      {
        sequence: 2,
        eventId: '01JF6Z3M4K7Q8R9S0T1V2W3X4Z',
        action: 'member.role_updated',
        fact: `Lin: viewer → ${edited ? 'admin' : 'member'}`,
        bodyHashNow: edited ? H.body2Edited : H.body2,
        bodyHash: bodyHash2,
        prevHash: H.seal1,
        hash: hash2,
        hashNow: bodyHash2 === H.body2Edited ? H.seal2Edited : H.seal2,
      },
      {
        sequence: 3,
        eventId: '01JF6Z3M4K7Q8R9S0T1V2W3X50',
        action: 'member.removed',
        fact: 'denied',
        bodyHashNow: H.body3,
        bodyHash: H.body3,
        prevHash: prev3,
        hash: stage >= 4 ? H.seal3Rewritten : H.seal3,
        hashNow: prev3 === H.seal2Edited ? H.seal3Rewritten : H.seal3,
      },
    ];
  }

  const ORIGINAL = linksAt(0);

  let stage = $state(0);

  const links = $derived(linksAt(stage));

  function changed(index: number, field: 'bodyHash' | 'prevHash' | 'hash') {
    return links[index]![field] !== ORIGINAL[index]![field];
  }

  const problems = $derived.by(() => {
    const found: { kind: string; sequence: number; eventId: string }[] = [];
    let before: string | null = null;

    for (const link of links) {
      const at = { sequence: link.sequence, eventId: link.eventId };

      if (link.prevHash !== before) found.push({ kind: 'chain_broken', ...at });
      if (link.hashNow !== link.hash) found.push({ kind: 'hash_mismatch', ...at });
      if (link.bodyHashNow !== link.bodyHash) found.push({ kind: 'body_mismatch', ...at });
      before = link.hash;
    }

    return found;
  });

  function short(hash: string | null) {
    return hash === null ? 'null' : `${hash.slice(0, 8)}…`;
  }

  function shortId(id: string) {
    return `${id.slice(0, 4)}…${id.slice(-3)}`;
  }

  function broken(index: number) {
    return index > 0 && links[index]!.prevHash !== links[index - 1]!.hash;
  }
</script>

<div class="hc">
  <div class="actions">
    <button type="button" class="primary" disabled={stage === STAGES.length - 1} onclick={() => (stage += 1)}>
      {STAGES[stage]!.button}
    </button>
    <button type="button" disabled={stage === 0} onclick={() => (stage = 0)}>Reset</button>
  </div>

  <p class="title" aria-live="polite">{STAGES[stage]!.title}</p>

  <div class="chain">
    {#each links as link, index (link.sequence)}
      {#if index > 0}
        <div class="conn" class:bad={broken(index)} aria-hidden="true">
          <span class="line"></span>
          <span class="tip"></span>
        </div>
      {/if}
      <div class="link" class:bad={problems.some((p) => p.sequence === link.sequence)}>
        <p class="seq mono">#{link.sequence}<span class="action">{link.action}</span></p>
        <p class="fact mono" class:edited={stage >= 1 && index === 1}>{link.fact}</p>
        <dl>
          <dt>bodyHash</dt>
          <dd class:red={link.bodyHashNow !== link.bodyHash}>
            {#key link.bodyHash}<span class="v" class:changed={changed(index, 'bodyHash')}>{short(link.bodyHash)}</span>{/key}
          </dd>
          <dt class="now">computed</dt>
          <dd class="now" class:on={link.bodyHashNow !== link.bodyHash}>{short(link.bodyHashNow)}</dd>
          <dt>prevHash</dt>
          <dd class:red={broken(index)}>
            {#key link.prevHash}<span class="v" class:changed={changed(index, 'prevHash')}>{short(link.prevHash)}</span>{/key}
          </dd>
          <dt>hash</dt>
          <dd class:red={link.hashNow !== link.hash}>
            {#key link.hash}<span class="v" class:changed={changed(index, 'hash')}>{short(link.hash)}</span>{/key}
          </dd>
          <dt class="now">computed</dt>
          <dd class="now" class:on={link.hashNow !== link.hash}>{short(link.hashNow)}</dd>
        </dl>
      </div>
    {/each}
  </div>

  <div class="verify mono" aria-live="polite">
    <p class="call">await audit.verify()</p>
    {#if problems.length === 0}
      <p class="ok">problems: []</p>
    {:else}
      {#each problems as problem (problem.kind + problem.sequence)}
        <p class="problem">
          {`{ kind: '${problem.kind}', sequence: ${problem.sequence}, eventId: '${shortId(problem.eventId)}' }`}
        </p>
      {/each}
    {/if}
  </div>

</div>

<style>
  .hc {
    max-width: 44rem;
    margin: 0 auto;
    container-type: inline-size;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .title {
    min-height: 2.6rem;
    margin-bottom: 0.75rem;
    font-weight: 600;
    font-size: 14px;
  }

  .chain {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 1.25rem minmax(0, 1fr) 1.25rem minmax(0, 1fr);
    align-items: center;
  }

  .link {
    padding: 0.55rem 0.65rem 0.5rem;
    border: 1px solid var(--border);
    border-top: 3px solid var(--ch-e);
    background: var(--card);
    transition: border-color 0.3s;
  }

  .link.bad {
    border-color: var(--destructive);
  }

  .seq {
    display: grid;
    font-size: 13px;
    font-weight: 600;
  }

  .action {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 10.5px;
    font-weight: 400;
    color: var(--muted-foreground);
  }

  .fact {
    margin: 0.2rem 0 0.4rem;
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .fact.edited {
    color: var(--destructive);
    text-decoration: underline dotted;
  }

  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.05rem 0.5rem;
    margin: 0;
    font-family: var(--font-mono);
    font-size: 10.5px;
    line-height: 1.55;
  }

  dt {
    color: var(--muted-foreground);
  }

  dd {
    margin: 0;
    white-space: nowrap;
  }

  dd.red {
    color: var(--destructive);
  }

  .now {
    visibility: hidden;
    color: var(--muted-foreground);
    font-style: italic;
  }

  dd.now.on,
  dt.now:has(+ dd.now.on) {
    visibility: visible;
  }

  .v.changed {
    display: inline-block;
    text-decoration: underline dotted;
    animation: flash 0.9s ease-out;
  }

  @keyframes flash {
    from {
      background: color-mix(in oklab, var(--ch-a) 35%, transparent);
    }
    to {
      background: transparent;
    }
  }

  .conn {
    position: relative;
    height: 100%;
    min-height: 1.5rem;
    color: var(--ch-e);
    transition: color 0.3s;
  }

  .conn.bad {
    color: var(--destructive);
  }

  .line {
    position: absolute;
    left: 0;
    right: 6px;
    top: 50%;
    border-top: 1.5px solid currentColor;
  }

  .conn.bad .line {
    border-top-style: dashed;
  }

  .tip {
    position: absolute;
    right: 0;
    top: calc(50% - 4px);
    border: 4.5px solid transparent;
    border-left: 6px solid currentColor;
    border-right: 0;
  }

  .verify {
    min-height: 3.6rem;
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

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }

  button {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 0.3rem 0.65rem;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--foreground);
    cursor: pointer;
  }

  button.primary {
    border-color: var(--destructive);
    color: var(--destructive);
  }

  button:hover:not(:disabled) {
    border-color: var(--muted-foreground);
  }

  button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }

  @container (max-width: 30rem) {
    .title {
      min-height: 4.1rem;
    }

    .chain {
      grid-template-columns: minmax(0, 1fr);
      max-width: 17rem;
      margin: 0 auto;
    }

    .conn {
      height: 1.6rem;
    }

    .line {
      left: 50%;
      right: auto;
      top: 0;
      bottom: 6px;
      border-top: 0;
      border-left: 1.5px solid currentColor;
    }

    .conn.bad .line {
      border-left-style: dashed;
    }

    .tip {
      right: auto;
      left: calc(50% - 3.75px);
      top: auto;
      bottom: 0;
      border: 4.5px solid transparent;
      border-top: 6px solid currentColor;
      border-bottom: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .v.changed {
      animation: none;
    }
  }
</style>
