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
  {@render view.user(user)}
{:else}
  <span>{userLabel(user)}</span>
{/if}
