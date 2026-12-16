import type { APIContext } from 'astro';

export function GET(context: APIContext) {
  return new Response(
    `User-agent: *\nAllow: /\n\nSitemap: ${new URL('sitemap-index.xml', context.site)}\n`,
  );
}
