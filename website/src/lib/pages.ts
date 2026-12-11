import { getCollection } from 'astro:content';
import type { CollectionEntry } from 'astro:content';

export type Page = CollectionEntry<'pages'>;

/** `01.start` → `start`. The number only orders the files. */
export function strip(part: string) {
  return part.replace(/^\d+\./, '');
}

/** A page's URL is its path under `content/`, without order numbers or `index`: `docs/01.start/index` → `/docs/start/`. */
export function hrefOf(id: string) {
  const parts = id
    .split('/')
    .map(strip)
    .filter((part) => part !== 'index');

  return parts.length ? `/${parts.join('/')}/` : '/';
}

/**
 * The URLs that files in `src/pages/` already take (`index.astro` → `/`, `404.astro` → `/404/`). Dynamic routes
 * (`[...slug].astro`) are left out: they're what serves `content/`.
 */
const reserved = new Map(
  Object.keys(import.meta.glob('/src/pages/**/*.{astro,md,mdx,ts,js}'))
    .filter((file) => !file.includes('['))
    .map((file) => {
      // Astro keeps numbers in these names (`01.x.astro` is `/01.x/`), so only `index` is dropped, not hrefOf's prefixes.
      const route = file
        .replace(/^\/src\/pages\//, '')
        .replace(/\.(astro|md|mdx|ts|js)$/, '')
        .replace(/(^|\/)index$/, '');
      return [route ? `/${route}/` : '/', file.slice(1)] as const;
    }),
);

/** Every page to build. Drafts only in `pnpm dev`. */
export async function getPages(): Promise<Page[]> {
  const pages = await getCollection('pages', (page) => import.meta.env.DEV || !page.data.draft);

  for (const page of pages) {
    const taken = reserved.get(hrefOf(page.id));

    if (taken) {
      throw new Error(
        `${page.filePath ?? page.id} would be at ${hrefOf(page.id)}, which ${taken} already serves. Move or rename one.`,
      );
    }
  }

  return pages;
}
