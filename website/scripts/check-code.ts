/**
 * The one place docs code is type-checked. Each docs page must compile as MDX, and each ```ts twoslash block must
 * type-check (errors fail unless the block marks them with `// @errors:`). Rendering never runs the compiler: it
 * reads src/lib/twoslash-cache.json, which this script writes.
 *
 *   node scripts/check-code.ts                        every page; also fails when the cache is out of date
 *   node scripts/check-code.ts content/docs/05.ui/*.mdx   only these pages (a faster loop)
 *   node scripts/check-code.ts --write                 saves the cache; run it after you change a block
 *
 * The cache is committed, so a fresh clone and CI render type boxes without compiling. The check compares each
 * saved entry with a fresh one, so it also catches changes that are not in the page, such as new types in a
 * package. `pnpm typecheck` runs this.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '@mdx-js/mdx';
import remarkDirective from 'remark-directive';
import { CACHE_FILE, readCache, twoslashKey } from '#lib/twoslash-cache.ts';
import { docsTwoslasher } from '#lib/twoslash.ts';
import type { TwoslashEntry } from '#lib/twoslash-cache.ts';

function listContentFiles() {
  return readdirSync('content', { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.mdx'))
    .sort()
    .map((file) => join('content', file));
}

const args = process.argv.slice(2);
const write = args.includes('--write');
const explicitFiles = args.filter((arg) => arg !== '--write');
const checksAll = explicitFiles.length === 0;
const files = checksAll ? listContentFiles() : explicitFiles;

const problems: string[] = [];
let hasStale = false;
const fresh: Record<string, TwoslashEntry> = {};
const saved = readCache();
const FENCE = /^```(\w+)([^\n]*)\n([\s\S]*?)^```$/gm;
const REFRESH_HINT =
  '\n\nTo save the types again, run `pnpm --filter @auditeur/website check-code --write`.';

for (const file of files) {
  const source = readFileSync(file, 'utf8');

  if (file.endsWith('.mdx')) {
    try {
      await compile(source, { remarkPlugins: [remarkDirective] });
    } catch (error) {
      problems.push(`${file}: MDX does not compile: ${(error as Error).message}`);
      continue;
    }
  }

  let checked = 0;

  for (const match of source.matchAll(FENCE)) {
    const [, lang, meta, rawCode] = match;

    if (!/(^|\s)twoslash(\s|$)/.test(meta!) || (lang !== 'ts' && lang !== 'tsx')) continue;

    const line = source.slice(0, match.index).split('\n').length;
    const code = rawCode!.replace(/\n$/, '');
    const key = twoslashKey(lang, code);
    checked++;

    try {
      const result = docsTwoslasher()(code, lang);
      fresh[key] = {
        code: result.code,
        queries: result.queries.map((query) => ({
          line: query.line,
          character: query.character,
          text: query.text ?? '',
        })),
        errors: result.errors.map((error) => ({
          line: error.line,
          character: error.character,
          text: error.text,
          code: error.code ?? 0,
        })),
      };
    } catch (error) {
      problems.push(`${file}:${line}: ${(error as Error).message.trim()}`);
      continue;
    }

    if (!write && JSON.stringify(saved[key]) !== JSON.stringify(fresh[key])) {
      hasStale = true;
      problems.push(
        `${file}:${line}: the saved types for this block are ${saved[key] ? 'out of date' : 'missing'}.`,
      );
    }
  }

  console.log(`${file}: ${checked} twoslash block(s)`);
}

if (!write && checksAll) {
  const orphans = Object.keys(saved).filter((key) => !(key in fresh)).length;
  if (orphans > 0) {
    hasStale = true;
    problems.push(
      `The saved types hold ${orphans} entr${orphans === 1 ? 'y' : 'ies'} no block uses.`,
    );
  }
}

if (problems.length > 0) {
  const refresh = hasStale ? REFRESH_HINT : '';
  console.error(`\n${problems.length} problem(s):\n\n${problems.join('\n\n')}${refresh}`);
  process.exit(1);
}

if (write) {
  const entries = checksAll ? fresh : { ...saved, ...fresh };
  const sorted = Object.fromEntries(
    Object.entries(entries).sort((a, b) => a[0].localeCompare(b[0])),
  );
  writeFileSync(CACHE_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`\nSaved ${Object.keys(sorted).length} entries.`);
}

console.log('\nAll good.');
