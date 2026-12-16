import * as pagefind from 'pagefind';
import type { AstroIntegration, AstroIntegrationLogger } from 'astro';

const TYPES: Record<string, string> = {
  js: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  wasm: 'application/wasm',
};

/**
 * Pagefind indexes the built site, so `astro dev` has no index. This serves one in dev, made from the dev server's
 * own pages: the first search crawls every page linked from the home page, and a changed file makes the next
 * search crawl again.
 */
export function pagefindDev(): AstroIntegration {
  return {
    name: 'pagefind-dev',
    hooks: {
      'astro:server:setup'(options) {
        const { server, logger } = options;
        let files: Promise<Map<string, Uint8Array>> | null = null;

        server.watcher.on('change', () => (files = null));

        server.middlewares.use('/pagefind/', async (req, res, next) => {
          const path = (req.url ?? '/').split('?')[0]!.slice(1);

          try {
            files ??= indexSite(`http://${req.headers.host}`, logger);
            const file = (await files).get(path);

            if (!file) return next();

            res.setHeader(
              'content-type',
              TYPES[path.split('.').pop()!] ?? 'application/octet-stream',
            );
            res.setHeader('cache-control', 'no-store');
            res.end(file);
          } catch (error) {
            files = null;
            next(error);
          }
        });
      },
    },
  };
}

async function indexSite(
  origin: string,
  logger: AstroIntegrationLogger,
): Promise<Map<string, Uint8Array>> {
  const started = Date.now();
  const { index, errors } = await pagefind.createIndex();

  if (!index) throw new Error(`Pagefind: ${errors.join(', ')}`);

  const seen = new Set(['/']);
  const queue = ['/'];

  while (queue.length > 0) {
    // A few pages at a time: the dev server renders each one on request.
    const batch = queue.splice(0, 6);

    await Promise.all(
      batch.map(async (url) => {
        const response = await fetch(origin + url);

        if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return;

        const html = await response.text();

        await index.addHTMLFile({ url, content: html });

        for (const [, href] of html.matchAll(/href="(\/[^"#?]*\/)"/g)) {
          if (!seen.has(href!)) {
            seen.add(href!);
            queue.push(href!);
          }
        }
      }),
    );
  }

  const { files } = await index.getFiles();

  await index.deleteIndex();
  logger.info(`Indexed ${seen.size} pages for search in ${Date.now() - started} ms`);

  return new Map(files.map((file) => [file.path, file.content]));
}
