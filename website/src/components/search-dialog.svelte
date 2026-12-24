<script lang="ts">
  import { navigate } from 'astro:transitions/client';
  import FileTextIcon from '~icons/ph/file-text-duotone';
  import HashIcon from '~icons/ph/hash';
  import * as Command from '$lib/components/ui/command/index.js';

  type Item = { title: string; href: string; label: string };
  /** `icon` is an SVG string rendered at build time from the chapter's frontmatter. */
  type Group = Item & { heading: string; icon: string; pages: Item[] };
  type Hit = { url: string; title: string; excerpt: string; section?: boolean };
  type PagefindSection = {
    url: string;
    title: string;
    excerpt: string;
    weighted_locations: { balanced_score: number }[];
  };
  type PagefindPage = {
    url: string;
    excerpt: string;
    meta: { title: string };
    sub_results: PagefindSection[];
  };
  type Pagefind = {
    init(): Promise<void>;
    debouncedSearch(
      term: string,
      options: object,
      delay: number,
    ): Promise<{ results: { data(): Promise<PagefindPage> }[] } | null>;
  };

  let { chapters, open = $bindable() }: { chapters: Group[]; open: boolean } = $props();

  let query = $state('');
  let hits = $state<Hit[]>([]);
  let pagefind: Pagefind | null = null;
  let pagefindMissing = false;
  let seq = 0;

  const all = $derived(chapters.flatMap((chapter) => [chapter, ...chapter.pages]));

  $effect(() => {
    const trimmed = query.trim();
    const mine = ++seq;

    if (!trimmed) {
      hits = [];
      return;
    }

    (async () => {
      const pf = await loadPagefind();
      let next: Hit[];

      if (pf) {
        const search = await pf.debouncedSearch(trimmed, {}, 150);
        if (!search) return;
        const data = await Promise.all(search.results.slice(0, 8).map((result) => result.data()));
        next = data.flatMap((page) => {
          const sections = bestSections(page);
          // Pagefind's page excerpt is often its best section's: show it once, on the section.
          const shown = sections.some((section) => section.excerpt === page.excerpt);
          const excerpt = shown ? '' : page.excerpt;

          return [{ url: page.url, title: page.meta.title, excerpt }, ...sections];
        });
      } else {
        const needle = trimmed.toLowerCase();
        next = all
          .filter((item) => item.title.toLowerCase().includes(needle))
          .slice(0, 10)
          .map((item) => ({ url: item.href, title: item.title, excerpt: '' }));
      }

      if (mine === seq) hits = next;
    })();
  });

  loadPagefind();

  async function loadPagefind() {
    if (pagefind || pagefindMissing) return pagefind;

    try {
      const path = '/pagefind/pagefind.js';
      pagefind = await import(/* @vite-ignore */ path);
      await pagefind.init();
    } catch {
      // The index failed to load; fall back to matching titles.
      pagefindMissing = true;
    }

    return pagefind;
  }

  /** The page's two headings that match best, so a hit inside a long page links to its section. */
  function bestSections(page: PagefindPage): Hit[] {
    return page.sub_results
      .filter((section) => section.url !== page.url)
      .toSorted((a, b) => scoreOf(b) - scoreOf(a))
      .slice(0, 2)
      .map((section) => ({
        url: section.url,
        title: section.title,
        excerpt: section.excerpt,
        section: true,
      }));
  }

  function scoreOf(section: PagefindSection): number {
    return section.weighted_locations.reduce((sum, location) => sum + location.balanced_score, 0);
  }

  function go(href: string) {
    open = false;
    navigate(href);
  }
</script>

<Command.Dialog
  bind:open
  shouldFilter={false}
  title="Search the docs"
  description="Search pages by title or content"
  class="sm:max-w-xl"
>
  <Command.Input placeholder="Search the docs…" bind:value={query} />
  <!-- Fixed height so the centered dialog doesn't jump as results change. -->
  <Command.List class="h-[min(60vh,28rem)] max-h-none">
    {#if query.trim()}
      <Command.Empty>No results for “{query}”.</Command.Empty>
      <Command.Group>
        {#each hits as hit (hit.url)}
          <Command.Item
            value={hit.url}
            onSelect={() => go(hit.url)}
            class={['items-start py-2', hit.section && 'ps-8']}
          >
            {#if hit.section}
              <HashIcon class="mt-0.5 size-3.75 text-muted-foreground" />
            {:else}
              <FileTextIcon class="mt-0.5 size-3.75 text-muted-foreground" />
            {/if}
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="font-medium text-foreground">{hit.title}</span>
              {#if hit.excerpt}
                <!-- Pagefind escapes content and wraps matches in <mark>. -->
                <span
                  class="line-clamp-2 text-xs text-muted-foreground [&_mark]:bg-transparent [&_mark]:font-medium [&_mark]:text-ch-e"
                >
                  <!-- eslint-disable-next-line svelte/no-at-html-tags -- Pagefind escapes the excerpt and only adds <mark> tags. -->
                  {@html hit.excerpt}
                </span>
              {/if}
            </span>
          </Command.Item>
        {/each}
      </Command.Group>
    {:else}
      {#each chapters as chapter (chapter.href)}
        <Command.Group heading="{chapter.label} · {chapter.heading}">
          {#each chapter.pages as page (page.href)}
            <Command.Item value={page.href} onSelect={() => go(page.href)}>
              <!-- eslint-disable-next-line svelte/no-at-html-tags -- Trusted icon SVG rendered at build time. -->
              {@html chapter.icon}
              <span class="flex-1 truncate">{page.title}</span>
              <span class="label-mono text-[10px]">{page.label}</span>
            </Command.Item>
          {/each}
        </Command.Group>
      {/each}
    {/if}
  </Command.List>
  <div class="flex justify-end border-t px-3 py-2 text-xs text-muted-foreground">
    <a
      href="https://pagefind.app"
      target="_blank"
      rel="noopener"
      class="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
    >
      Search by
      <!-- Pagefind's mark, from pagefind.app/pagefind.svg; black → text colour, white → page background. -->
      <svg viewBox="0 18 120 80" class="h-3 w-auto" aria-hidden="true">
        <path
          fill-rule="evenodd"
          d="M60 97C93.14 97 120 81.84 120 63.14V50.83h-4.09C107.18 38.22 85.44 29.29 60 29.29s-47.18 8.93-55.91 21.54H0v12.31C0 81.84 26.86 97 60 97Z"
          fill="currentColor"
        />
        <path
          d="M116 52c0 7.32-5.27 14.74-15.55 20.56C90.3 78.31 76.01 82 60 82s-30.3-3.69-40.45-9.44C9.27 66.74 4 59.32 4 52s5.27-14.74 15.55-20.56C29.7 25.69 43.99 22 60 22s30.3 3.69 40.45 9.44C110.73 37.26 116 44.68 116 52Z"
          class="fill-background"
          stroke="currentColor"
          stroke-width="8"
        />
        <path
          d="m57.89 72.06 29.39-30.22c1.35-1.38.15-3.68-1.75-3.37L26.08 48.11c-2.1.34-2.29 3.28-.25 3.89l20.89 6.26c.5.15.93.5 1.18.96l6.8 12.41c.65 1.18 2.25 1.4 3.19.43Z"
          fill="currentColor"
        />
        <ellipse cx="58" cy="53.5" rx="7" ry="4.5" class="fill-background" />
      </svg>
      <span class="font-medium">Pagefind</span>
    </a>
  </div>
</Command.Dialog>
