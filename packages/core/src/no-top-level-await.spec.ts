import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const NOT_SHIPPED = /\.(spec|bench|test-d)\.ts$/;
// The `auditeur` command's entry: Node runs it, and no module imports it.
const COMMAND_ENTRY = 'cli/main.ts';

/** Every `await` (and `for await`) outside a function, as `line:column`. */
function topLevelAwaits(code: string): string[] {
  const file = ts.createSourceFile('file.ts', code, ts.ScriptTarget.Latest, true);
  const found: string[] = [];

  function visit(node: ts.Node): void {
    if (ts.isFunctionLike(node)) return;

    if (
      ts.isAwaitExpression(node) ||
      (ts.isForOfStatement(node) && node.awaitModifier !== undefined)
    ) {
      const { line, character } = file.getLineAndCharacterOfPosition(node.getStart());

      found.push(`${line + 1}:${character + 1}`);
    }

    ts.forEachChild(node, visit);
  }

  visit(file);

  return found;
}

it('finds an await outside a function, however it is written', () => {
  expect(topLevelAwaits('const a =\n  await b();\nfor await (const c of d) {}')).toEqual([
    '2:3',
    '3:1',
  ]);
  expect(
    topLevelAwaits('async function f() { await g(); }\nconst h = async () => await i;'),
  ).toEqual([]);
});

// A top-level await makes every module that imports auditeur load asynchronously, which breaks
// apps whose bundles have import cycles: their values stay undefined.
it.skipIf(globalThis.navigator?.userAgent === 'Cloudflare-Workers')(
  'has no top-level await in shipped code',
  async () => {
    const root = fileURLToPath(new URL('.', import.meta.url));
    const files = (await readdir(root, { recursive: true })).filter(
      (file) => file.endsWith('.ts') && !NOT_SHIPPED.test(file) && file !== COMMAND_ENTRY,
    );
    const found: string[] = [];

    for (const file of files) {
      for (const at of topLevelAwaits(await readFile(`${root}${file}`, 'utf8'))) {
        found.push(`${file}:${at}`);
      }
    }

    expect(found).toEqual([]);
  },
);
