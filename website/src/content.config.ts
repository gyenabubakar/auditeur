import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/**
 * Every Markdown page of the site, from `content/`. Where a file sits is its URL (src/lib/pages.ts):
 * `content/docs/02.postgres/01.drizzle.mdx` is `/docs/postgres/drizzle/`.
 */
const pages = defineCollection({
  loader: glob({
    pattern: '**/*.{md,mdx}',
    base: './content',
    generateId: (options) => options.entry.replace(/\.mdx?$/, ''),
  }),
  schema: z.object({
    title: z.string(),
    /** A shorter name for the sidebar, when the title is written for search. */
    sidebarTitle: z.string().optional(),
    description: z.string(),
    /** Only built by `pnpm dev`, e.g. the illustration samples. */
    draft: z.boolean().default(false),
    /** Chapter icon, e.g. "ph-bell". Used on chapter index.md files. */
    icon: z.string().optional(),
    /** Iconify customisations for `icon`, plus `weight` (default "duotone"). */
    iconify: z
      .object({
        weight: z.enum(['thin', 'light', 'regular', 'bold', 'fill', 'duotone']).optional(),
        width: z.union([z.string(), z.number()]).optional(),
        height: z.union([z.string(), z.number()]).optional(),
        rotate: z.number().optional(),
        hFlip: z.boolean().optional(),
        vFlip: z.boolean().optional(),
      })
      .optional(),
  }),
});

export const collections = { pages };
