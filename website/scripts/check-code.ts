/**
 * Checks docs pages without building the site: each MDX file must compile, and each ```ts twoslash block must
 * type-check with the same compiler the build uses (src/lib/twoslash.ts).
 *
 *   node scripts/check-code.ts content/docs/03.integrity/*.mdx
 *
 * Exits 1 and prints each problem when anything fails. The build runs the same checks, so this is only a faster loop.
 */
import { readFileSync } from 'node:fs';
import { compile } from '@mdx-js/mdx';
import remarkDirective from 'remark-directive';
import { docsTwoslasher } from '../src/lib/twoslash.ts';

const files = process.argv.slice(2);
const problems: string[] = [];
const FENCE = /^```(\w+)([^\n]*)\n([\s\S]*?)^```$/gm;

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
    const [, lang, meta, code] = match;

    if (!/(^|\s)twoslash(\s|$)/.test(meta!) || (lang !== 'ts' && lang !== 'tsx')) continue;

    const line = source.slice(0, match.index).split('\n').length;
    checked++;

    try {
      docsTwoslasher()(code!, lang);
    } catch (error) {
      problems.push(`${file}:${line}: ${(error as Error).message.trim()}`);
    }
  }

  console.log(`${file}: ${checked} twoslash block(s)`);
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n\n${problems.join('\n\n')}`);
  process.exit(1);
}

console.log('\nAll good.');
