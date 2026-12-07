import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { relativizeTildeImports } from '../../scripts/vite-dts.ts';

const distRoot = resolve(import.meta.dirname, 'dist');

export default defineConfig({
  plugins: [
    dts({
      exclude: ['**/*.spec.ts', '**/*.test.ts', '**/*.test-d.ts', '**/*.bench.ts', '**/_test/**'],
      beforeWriteFile: (filePath, content) =>
        // `_types/` holds declarations core compiles against, not ones it ships.
        filePath.includes('/_types/') ? false : relativizeTildeImports(distRoot)(filePath, content),
    }),
  ],
  resolve: {
    alias: {
      '~': resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
        memory: resolve(import.meta.dirname, 'src/memory/index.ts'),
        testing: resolve(import.meta.dirname, 'src/testing/index.ts'),
        'adapter-tests': resolve(import.meta.dirname, 'src/adapter-tests/index.ts'),
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [/^node:/, 'vitest', '@standard-schema/spec'],
    },
  },
});
