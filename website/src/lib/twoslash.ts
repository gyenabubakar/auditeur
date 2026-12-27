import { realpathSync } from 'node:fs';
import { createTwoslasher } from 'twoslash';

/**
 * pnpm builds a separate drizzle-orm for the website (wrangler adds @cloudflare/workers-types to its peers), and
 * TypeScript sees its types as different from the ones the database packages were built against. Docs code resolves
 * drizzle-orm from @auditeur/postgres instead, as an app with one drizzle-orm would.
 */
function drizzlePaths() {
  const root = realpathSync(
    new URL('../../../packages/postgres/node_modules/drizzle-orm', import.meta.url),
  );

  return { 'drizzle-orm': [root], 'drizzle-orm/*': [`${root}/*`] };
}

let twoslasher: ReturnType<typeof createTwoslasher> | undefined;

/** The compiler docs code runs through: the settings of a strict app on Node. Only scripts/check-code.ts uses it. */
export function docsTwoslasher() {
  twoslasher ??= createTwoslasher({
    compilerOptions: {
      strict: true,
      target: 99 /* ESNext */,
      module: 99 /* ESNext */,
      moduleResolution: 100 /* Bundler */,
      types: ['node'],
      skipLibCheck: true,
      paths: drizzlePaths(),
    },
  });

  return twoslasher;
}
