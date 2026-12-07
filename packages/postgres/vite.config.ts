import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { tildeAlias } from '../../scripts/tilde-alias.ts';
import { relativizeTildeImports } from '../../scripts/vite-dts.ts';

function src(file: string): string {
  return resolve(import.meta.dirname, 'src', file);
}

export default defineConfig({
  plugins: [
    tildeAlias(),
    dts({
      include: ['src'],
      exclude: ['**/*.spec.ts', '**/*.test.ts', '**/*.test-d.ts'],
      entryRoot: 'src',
      beforeWriteFile: relativizeTildeImports(resolve(import.meta.dirname, 'dist')),
    }),
  ],
  build: {
    target: 'node22',
    lib: {
      entry: {
        index: src('index.ts'),
        pg: src('pg/index.ts'),
        drizzle: src('drizzle/index.ts'),
        'drizzle-schema': src('drizzle/schema.ts'),
        cli: src('cli/main.ts'),
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [/^node:/, 'auditeur', 'commander', 'pg', /^drizzle-orm/],
    },
  },
});
