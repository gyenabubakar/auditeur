<script lang="ts">
  import type { AuditStreamsSource } from 'auditeur';
  import * as AuditStreams from '$lib/registry/audit-streams/index.js';

  let { source }: { source: AuditStreamsSource } = $props();
</script>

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
