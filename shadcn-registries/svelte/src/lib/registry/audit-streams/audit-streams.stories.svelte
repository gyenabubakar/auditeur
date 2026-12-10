<script module lang="ts">
  import { ar, de } from '@auditeur/svelte/translations';
  import { defineMeta } from '@storybook/svelte-vite';
  import type { AuditStreamsSource, StreamDTO } from 'auditeur';
  import AuditStreamsPage from '$lib/_test/audit-streams-page.svelte';
  import { streamsSource } from '$lib/_test/streams-source.js';
  import * as AuditStreams from './index.js';

  const { Story } = defineMeta({ title: 'Audit log streams' });

  const stream: StreamDTO = {
    tenantId: 'tenant_acme',
    streamId: 'stream_1',
    destinationType: 'datadog',
    filter: 'action:member.*',
    pii: 'mask',
    cursor: 120,
    status: 'failing',
    failures: 4,
    lastError: 'Datadog answered 403: the API key is not valid.',
    lastDeliveredAt: '2026-12-01T09:00:00.000Z',
    nextAttemptAt: '2026-12-01T09:20:00.000Z',
    createdAt: '2026-11-01T09:00:00.000Z',
  };

  /** A source with one failing stream, for the status block. */
  const failing: AuditStreamsSource = {
    ...streamsSource(),
    list: async () => [stream, { ...stream, streamId: 'stream_2', destinationType: 'webhook', status: 'active', failures: 0, lastError: null, nextAttemptAt: null, filter: null }],
  };
</script>

<Story name="Page">
  <AuditStreamsPage source={streamsSource()} />
</Story>

<Story name="A failing stream">
  <AuditStreams.Root source={failing}>
    <AuditStreams.Status />
    <AuditStreams.List />
  </AuditStreams.Root>
</Story>

<Story name="In German">
  <AuditStreams.Root source={failing} translation={de} locale="de">
    <AuditStreams.Status />
    <AuditStreams.List />
    <AuditStreams.Create>
      <AuditStreams.Destination type="webhook" />
      <AuditStreams.Destination type="s3" />
      <AuditStreams.Filter />
    </AuditStreams.Create>
  </AuditStreams.Root>
</Story>

<Story name="In Arabic, right to left">
  <AuditStreams.Root source={failing} translation={ar} locale="ar">
    <AuditStreams.Status />
    <AuditStreams.List />
    <AuditStreams.Create>
      <AuditStreams.Destination type="webhook" />
      <AuditStreams.Destination type="s3" />
      <AuditStreams.Filter />
    </AuditStreams.Create>
  </AuditStreams.Root>
</Story>
