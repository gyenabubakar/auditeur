import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const NOT_SHIPPED = /\.(spec|bench|test-d)\.ts$/;

// A top-level await makes every module that imports auditeur load asynchronously, which breaks
// apps whose bundles have import cycles: their values stay undefined.
it.skipIf(globalThis.navigator?.userAgent === 'Cloudflare-Workers')(
  'has no top-level await in shipped code',
  async () => {
    const root = fileURLToPath(new URL('.', import.meta.url));
    const files = (await readdir(root, { recursive: true })).filter(
      (file) => file.endsWith('.ts') && !NOT_SHIPPED.test(file),
    );
    const found: string[] = [];

    for (const file of files) {
      const lines = (await readFile(`${root}${file}`, 'utf8')).split('\n');

      lines.forEach((line, index) => {
        if (/^(?![\s/*]).*\bawait\b/.test(line)) found.push(`${file}:${index + 1}`);
      });
    }

    expect(found).toEqual([]);
  },
);
