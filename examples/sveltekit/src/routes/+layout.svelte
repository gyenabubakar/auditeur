<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { page } from '$app/state';
  import type { LayoutProps } from './$types';
  import './layout.css';

  let { data, children }: LayoutProps = $props();

  const links = [
    { href: '/', label: 'Members' },
    { href: '/audit', label: 'Audit log' },
    { href: '/audit/streams', label: 'Log streams' },
  ];
</script>

{#if data.me}
  <header class="border-b">
    <nav class="mx-auto flex max-w-6xl flex-wrap items-center gap-1 px-4 py-2" aria-label="Main">
      <span class="mr-4 font-semibold">Acme</span>
      {#each links as link (link.href)}
        <Button
          href={link.href}
          variant={page.url.pathname === link.href ? 'secondary' : 'ghost'}
          size="sm"
          aria-current={page.url.pathname === link.href ? 'page' : undefined}
        >
          {link.label}
        </Button>
      {/each}
      <form method="POST" action="/?/signOut" class="ml-auto flex items-center gap-3 text-sm">
        <span class="text-muted-foreground">{data.me.name}, {data.me.role}</span>
        <Button type="submit" variant="outline" size="sm">Sign out</Button>
      </form>
    </nav>
  </header>
{/if}

<main class="mx-auto max-w-6xl px-4 py-8">
  {@render children()}
</main>
