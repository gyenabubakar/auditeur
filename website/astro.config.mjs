// @ts-check
import { rmSync } from 'node:fs';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import svelte from '@astrojs/svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import remarkDirective from 'remark-directive';
import Icons from 'unplugin-icons/vite';
import {
  markdownErrors,
  rehypeHeadingAnchors,
  rehypePierre,
  remarkCallouts,
  reportErrors,
} from './src/lib/markdown.ts';

/** @type {URL | undefined} */
let buildCache;

export default defineConfig({
  // Set SITE_URL in the Workers Builds variables (the workers.dev address until the domain exists).
  // Sitemap, robots.txt, canonical links and share-card image URLs are all built from it.
  site: process.env.SITE_URL ?? 'https://auditeur.dev',
  integrations: [
    svelte(),
    sitemap(),
    {
      // Astro only logs a page that fails to render; this turns those errors into a failed build.
      name: 'fail-on-markdown-errors',
      hooks: {
        'astro:config:done'({ config }) {
          // Builds keep content in cacheDir. (The dev server keeps its own in .astro/; deleting that breaks it.)
          buildCache = new URL('data-store.json', config.cacheDir);
        },
        'astro:build:done'() {
          if (markdownErrors.length === 0) return;

          // The content cache keeps a page that failed to render as if it rendered, so the next build would skip
          // it and pass. Dropping the cache makes the next build render every page again. `astro check` fills the
          // same cache without reporting render errors, so CI builds with --force (build:fresh).
          if (buildCache) rmSync(buildCache, { force: true });
          throw new Error(
            `${markdownErrors.length} page(s) failed to render:\n${markdownErrors.map((error) => `  ${error}`).join('\n')}`,
          );
        },
      },
    },
  ],
  // Inline the CSS into each page instead of loading it as render-blocking files.
  build: { inlineStylesheets: 'always' },
  markdown: {
    syntaxHighlight: false,
    processor: unified({
      remarkPlugins: [remarkDirective, remarkCallouts].map(reportErrors),
      rehypePlugins: [rehypeHeadingAnchors, rehypePierre].map(reportErrors),
    }),
  },
  vite: {
    // Svelte components import icons as `~icons/ph/<name>`; .astro files use src/components/icon.astro.
    plugins: [tailwindcss(), Icons({ compiler: 'svelte' })],
  },
});
