<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import CheckCircleIcon from '~icons/ph/check-circle-fill';
  import DownloadIcon from '~icons/ph/download-simple';
  import FunnelIcon from '~icons/ph/funnel-simple';
  import LockIcon from '~icons/ph/lock-simple-fill';
  import RobotIcon from '~icons/ph/robot';
  import KeyIcon from '~icons/ph/key';
  import UserIcon from '~icons/ph/user';
  import GlobeIcon from '~icons/ph/globe-simple';

  /*
   * A static copy of the audit-log block from shadcn-registries/svelte, filled with entries the catalog writes
   * (src/catalog in core): the same actions, labels and sentences. `null` in a sentence is a value that was erased.
   */
  type Kind = 'user' | 'agent' | 'api_key' | 'anonymous';
  type Entry = {
    sequence: number;
    time: string;
    action: string;
    label: string;
    actor: { name: string; kind: Kind; note?: string };
    sentence: (string | null)[];
    outcome: 'allowed' | 'denied';
    target?: string;
    affected?: string | null;
    changes?: { field: string; before: string; after: string };
    country: string;
    request: string;
    hash: string;
  };

  const ARRIVING: Entry = {
    sequence: 4821,
    time: '16:42:07',
    action: 'member.role_updated',
    label: 'Role changed',
    actor: { name: 'Ada Moreau', kind: 'user' },
    sentence: ['Ada Moreau changed the role of Lin Park to admin'],
    outcome: 'allowed',
    target: 'Lin Park',
    affected: 'lin@acme.dev',
    changes: { field: 'role', before: 'editor', after: 'admin' },
    country: 'Ghana',
    request: 'req_7Hq2cXv',
    hash: '9f3c51e0b27d',
  };

  const EARLIER: Entry[] = [
    {
      sequence: 4820,
      time: '16:05:51',
      action: 'member.removed',
      label: 'Member removed',
      actor: { name: 'Ada Moreau', kind: 'user' },
      sentence: ['Ada Moreau removed Sam Okafor'],
      outcome: 'allowed',
      target: 'Sam Okafor',
      affected: 'sam@acme.dev',
      country: 'Ghana',
      request: 'req_6TzW1mk',
      hash: '41d08ac9e5f2',
    },
    {
      sequence: 4819,
      time: '14:51:12',
      action: 'api_key.revoked',
      label: 'API key revoked',
      actor: { name: 'support-bot', kind: 'agent', note: 'for Ada Moreau' },
      sentence: ['support-bot revoked the API key ci-deploy'],
      outcome: 'allowed',
      target: 'ci-deploy',
      country: 'Ireland',
      request: 'req_5Rb8yQe',
      hash: 'c07e2f9a1b44',
    },
    {
      sequence: 4818,
      time: '13:20:40',
      action: 'impersonation.started',
      label: 'Impersonation started',
      actor: { name: 'Jon Reyes', kind: 'user', note: 'support' },
      sentence: ['Jon Reyes started acting as Lin Park'],
      outcome: 'allowed',
      affected: 'lin@acme.dev',
      country: 'Portugal',
      request: 'req_4Kx0pLs',
      hash: '7ab3d61c0e98',
    },
    {
      sequence: 4817,
      time: '11:02:18',
      action: 'auth.login_blocked',
      label: 'Login blocked',
      actor: { name: 'Anonymous', kind: 'anonymous' },
      sentence: ['Denied: A login as sam@acme.dev was blocked'],
      outcome: 'denied',
      country: 'Netherlands',
      request: 'req_3Jw9nAd',
      hash: 'e2958b7f3c10',
    },
    {
      sequence: 4816,
      time: '10:14:03',
      action: 'api_key.used_denied',
      label: 'API key refused',
      actor: { name: 'ci-deploy', kind: 'api_key' },
      sentence: ['Denied: ci-deploy was refused: it lacks the scope billing:write'],
      outcome: 'denied',
      target: 'ci-deploy',
      country: 'United States',
      request: 'req_2Hv7mZr',
      hash: '5c61a0d4e8b3',
    },
    {
      sequence: 4815,
      time: '09:20:47',
      action: 'api_key.created',
      label: 'API key created',
      actor: { name: 'Ada Moreau', kind: 'user' },
      sentence: ['Ada Moreau created the API key ci-deploy'],
      outcome: 'allowed',
      target: 'ci-deploy',
      country: 'Ghana',
      request: 'req_1Gu6kYp',
      hash: 'b8e4f17a2d65',
    },
    {
      sequence: 4814,
      time: '09:14:02',
      action: 'member.invited',
      label: 'Member invited',
      actor: { name: 'Ada Moreau', kind: 'user' },
      sentence: ['Ada Moreau invited ', null, ' as viewer'],
      outcome: 'allowed',
      affected: null,
      country: 'Ghana',
      request: 'req_0Ft5jXo',
      hash: '2d7c9e03f1a8',
    },
  ];

  const QUESTIONS = [
    { name: 'All of December', filter: 'created:2026-12', test: () => true },
    {
      name: 'Access changes',
      filter: 'action:member.* action:api_key.*',
      test: (entry: Entry) => /^(member|api_key)\./.test(entry.action),
    },
    { name: 'Denied', filter: 'outcome:denied', test: (entry: Entry) => entry.outcome === 'denied' },
    {
      name: 'Support sessions',
      filter: 'action:impersonation.*',
      test: (entry: Entry) => entry.action.startsWith('impersonation.'),
    },
    { name: 'Agents', filter: 'actor_type:agent', test: (entry: Entry) => entry.actor.kind === 'agent' },
  ];

  const KIND_ICON = { user: UserIcon, agent: RobotIcon, api_key: KeyIcon, anonymous: GlobeIcon };

  let entries = $state<Entry[]>(EARLIER);
  let arrived = $state(false);
  let sealed = $state(true);
  let questionName = $state(QUESTIONS[0].name);
  let selected = $state(4820);

  const question = $derived(QUESTIONS.find((item) => item.name === questionName)!);
  const visible = $derived(entries.filter((entry) => question.test(entry)));
  const current = $derived(visible.find((entry) => entry.sequence === selected) ?? visible[0]);

  function arrive() {
    entries = [ARRIVING, ...EARLIER];
    arrived = true;
    selected = ARRIVING.sequence;
  }

  onMount(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      arrive();
      return;
    }

    sealed = false;
    const timers = [
      setTimeout(arrive, 1100),
      setTimeout(() => (sealed = true), 2600),
    ];

    return () => timers.forEach(clearTimeout);
  });

  function isSealed(entry: Entry) {
    return entry.sequence !== ARRIVING.sequence || sealed;
  }
</script>

{#snippet sentence(parts: (string | null)[])}
  {#each parts as part, index (index)}
    {#if part === null}
      <span class="redacted" title="Erased">erased</span>
    {:else}
      {part}
    {/if}
  {/each}
{/snippet}

<div class="preview overflow-hidden border bg-card text-left shadow-[0_1px_0_var(--border),0_24px_48px_-24px_oklch(0.2_0.02_255/0.25)]">
  <!-- The app around the block: a page title, the tenant and the export button. -->
  <div class="flex items-center gap-3 border-b px-4 py-3 sm:px-5">
    <div class="min-w-0">
      <p class="text-[15px] font-semibold tracking-tight">Audit log</p>
      <p class="text-xs text-muted-foreground">Everything that happened in the Acme workspace</p>
    </div>
    <span
      class="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 border bg-background px-3 text-xs font-medium"
      aria-hidden="true"
    >
      <DownloadIcon class="size-3.5" /> Export CSV
    </span>
  </div>

  <div class="flex flex-wrap items-center gap-2 border-b bg-background/60 px-4 py-2.5 sm:px-5">
    <div class="flex h-8 min-w-0 flex-1 items-center gap-2 border bg-card px-2.5 font-mono text-[12.5px]">
      <FunnelIcon class="size-3.5 shrink-0 text-muted-foreground" />
      <span class="truncate" aria-live="polite">{question.filter}</span>
    </div>
    <div class="flex flex-wrap gap-1" role="group" aria-label="Saved questions">
      {#each QUESTIONS as item (item.name)}
        <button
          type="button"
          aria-pressed={item.name === questionName}
          onclick={() => (questionName = item.name)}
          class="h-8 border px-2.5 text-xs transition-colors hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
        >
          {item.name}
        </button>
      {/each}
    </div>
  </div>

  <div class="grid lg:grid-cols-[minmax(0,1fr)_19.5rem]">
    <div class="min-w-0">
      <div
        class="hidden grid-cols-[5.5rem_10rem_minmax(0,1fr)_4.5rem] gap-3 border-b px-5 py-2 text-[11px] font-medium text-muted-foreground md:grid"
        aria-hidden="true"
      >
        <span>When</span><span>Actor</span><span>What happened</span><span>Outcome</span>
      </div>
      <ul class="h-[24rem] overflow-hidden" aria-label="Entries">
        {#each visible as entry (entry.sequence)}
          {@const Icon = KIND_ICON[entry.actor.kind]}
          <li in:fly={{ y: -12, duration: entry.sequence === ARRIVING.sequence ? 450 : 0 }}>
            <button
              type="button"
              onclick={() => (selected = entry.sequence)}
              aria-pressed={current?.sequence === entry.sequence}
              class:arriving={!isSealed(entry)}
              class="row grid w-full grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 border-b px-4 py-2.5 text-left text-[13px] transition-colors hover:bg-muted/60 aria-pressed:bg-muted sm:px-5 md:grid-cols-[5.5rem_10rem_minmax(0,1fr)_4.5rem] md:items-center"
            >
              <span class="font-mono text-xs text-muted-foreground tabular-nums">{entry.time}</span>
              <span class="hidden min-w-0 items-center gap-1.5 md:flex">
                <Icon class="size-3.5 shrink-0 text-muted-foreground" />
                <span class="truncate">{entry.actor.name}</span>
              </span>
              <span class="min-w-0 truncate">{@render sentence(entry.sentence)}</span>
              <span class="hidden md:block">
                <span class:denied={entry.outcome === 'denied'} class="outcome">{entry.outcome}</span>
              </span>
            </button>
          </li>
        {/each}
        {#if visible.length === 0}
          <li class="px-5 py-10 text-center text-sm text-muted-foreground">
            No entries match this filter yet.
          </li>
        {/if}
      </ul>
    </div>

    <!-- The detail sheet, docked: what a click on a row opens. -->
    {#if current}
      <aside class="hidden border-l bg-background/40 lg:flex lg:flex-col" aria-label="Entry details">
        <div class="border-b px-5 py-4">
          <p class="text-xs text-muted-foreground">{current.label}</p>
          <p class="mt-1 text-[14px] leading-snug font-medium text-pretty">
            {@render sentence(current.sentence)}
          </p>
        </div>

        {#if current.changes}
          <div class="border-b px-5 py-3.5">
            <p class="text-[11px] font-medium text-muted-foreground">Changes</p>
            <div class="mt-2 grid grid-cols-[3.5rem_1fr_1fr] gap-px bg-border font-mono text-xs">
              <span class="bg-card px-2 py-1.5 text-muted-foreground">{current.changes.field}</span>
              <span class="before bg-card px-2 py-1.5">{current.changes.before}</span>
              <span class="after bg-card px-2 py-1.5">{current.changes.after}</span>
            </div>
          </div>
        {/if}

        <dl class="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 border-b px-5 py-3.5 text-xs">
          <dt class="text-muted-foreground">Actor</dt>
          <dd class="truncate">
            {current.actor.name}{#if current.actor.note}<span class="text-muted-foreground">, {current.actor.note}</span>{/if}
          </dd>
          {#if current.affected !== undefined}
            <dt class="text-muted-foreground">Affected</dt>
            <dd class="truncate">
              {#if current.affected === null}
                <span class="redacted">erased</span>
              {:else}
                {current.affected}
              {/if}
            </dd>
          {/if}
          {#if current.target}
            <dt class="text-muted-foreground">Target</dt>
            <dd class="truncate">{current.target}</dd>
          {/if}
          <dt class="text-muted-foreground">Country</dt>
          <dd>{current.country}</dd>
          <dt class="text-muted-foreground">Request</dt>
          <dd class="font-mono">{current.request}</dd>
        </dl>

        <div class="mt-auto px-5 py-4">
          {#if isSealed(current)}
            <p class="flex items-center gap-1.5 text-xs font-medium text-ch-e">
              <CheckCircleIcon class="size-3.5" /> Sealed as #{current.sequence}
            </p>
            <p class="mt-1.5 font-mono text-[11px] break-all text-muted-foreground">
              sha256 {current.hash}…
            </p>
          {:else}
            <p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span class="sealing-dot"></span> Waiting for the sealer
            </p>
            <p class="mt-1.5 font-mono text-[11px] text-muted-foreground">committed, not sealed yet</p>
          {/if}
          <p class="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <LockIcon class="size-3" /> Personal data encrypted per person
          </p>
        </div>
      </aside>
    {/if}
  </div>
</div>

<style>
  .preview {
    font-feature-settings: 'tnum';
  }

  .outcome {
    font-size: 11px;
    padding: 1px 6px;
    border: 1px solid color-mix(in oklab, var(--ch-e) 35%, transparent);
    color: var(--ch-e);
  }

  .outcome.denied {
    border-color: color-mix(in oklab, var(--destructive) 40%, transparent);
    color: var(--destructive);
  }

  .redacted {
    display: inline-block;
    vertical-align: -1px;
    padding: 0 6px;
    font-size: 10px;
    line-height: 15px;
    letter-spacing: 0.02em;
    color: var(--muted-foreground);
    background: repeating-linear-gradient(
      -45deg,
      var(--muted),
      var(--muted) 3px,
      color-mix(in oklab, var(--muted-foreground) 18%, var(--muted)) 3px,
      color-mix(in oklab, var(--muted-foreground) 18%, var(--muted)) 6px
    );
  }

  .before {
    color: var(--destructive);
    text-decoration: line-through;
    text-decoration-color: color-mix(in oklab, var(--destructive) 50%, transparent);
  }

  .after {
    color: var(--ch-e);
  }

  .row.arriving {
    background: color-mix(in oklab, var(--ch-e) 9%, transparent);
  }

  .row {
    transition: background-color 1.2s;
  }

  .sealing-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--muted-foreground);
    animation: pulse 1s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .sealing-dot {
      animation: none;
    }
  }
</style>
