<script lang="ts">
  import type { UserView } from 'auditeur';
  import { getAuditLogView } from './context.js';
  import { isRedacted, userLabel } from './format.js';
  import Hidden from './audit-log-hidden.svelte';

  let { user }: { user: UserView } = $props();

  const view = getAuditLogView();
</script>

{#if isRedacted(user.name) && isRedacted(user.email)}
  <Hidden value={user.name} />
{:else if view.user}
  <bdi>{@render view.user(user)}</bdi>
{:else}
  <bdi>{userLabel(user)}</bdi>
{/if}
