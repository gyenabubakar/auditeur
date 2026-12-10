<script lang="ts">
  import type { AuditStreamsSource } from 'auditeur';
  import * as AuditStreams from '#lib/components/audit-streams/index.js';
  import * as Card from '#lib/components/ui/card/index.js';
  import {
    createStream,
    listStreams,
    pauseStream,
    removeStream,
    resumeStream,
    testStream,
    updateStream,
  } from './streams.remote.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const source: AuditStreamsSource = {
    list: () => listStreams(),
    create: (input) => createStream(input),
    update: (id, input) => updateStream({ id, ...input }),
    pause: (id) => pauseStream({ id }),
    resume: (id) => resumeStream({ id }),
    remove: (id) => removeStream({ id }),
    test: (id) => testStream({ id }),
  };
</script>

<svelte:head><title>Log streams · Acme</title></svelte:head>

<div class="flex flex-col gap-6">
  <header class="flex flex-col gap-1">
    <h1 class="text-2xl font-semibold">Log streams</h1>
    <p class="text-muted-foreground text-sm">
      Send Acme's audit log to your own tools as entries are sealed: a webhook, Datadog, Splunk,
      S3 or OpenTelemetry.
    </p>
  </header>

  {#if data.admin}
    <AuditStreams.Root {source}>
      <AuditStreams.Status />
      <AuditStreams.List />
      <AuditStreams.Create>
        <AuditStreams.Destination type="webhook" />
        <AuditStreams.Destination type="datadog" />
        <AuditStreams.Destination type="splunk" />
        <AuditStreams.Destination type="s3" />
        <AuditStreams.Destination type="otlp" />
        <AuditStreams.Filter />
      </AuditStreams.Create>
    </AuditStreams.Root>
  {:else}
    <Card.Root>
      <Card.Content class="text-muted-foreground text-sm">
        Only admins manage log streams. Ask Ada, or sign in as an admin.
      </Card.Content>
    </Card.Root>
  {/if}
</div>
