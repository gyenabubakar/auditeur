import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { tildeAlias } from '../../scripts/tilde-alias.ts';
import { relativizeTildeImports } from '../../scripts/vite-dts.ts';

const distRoot = resolve(import.meta.dirname, 'dist');

export default defineConfig({
  plugins: [
    tildeAlias(),
    dts({
      exclude: ['**/*.spec.ts', '**/*.test.ts', '**/*.test-d.ts', '**/*.bench.ts', '**/_test/**'],
      beforeWriteFile: (filePath, content) =>
        // `_types/` holds declarations core compiles against, not ones it ships.
        filePath.includes('/_types/') ? false : relativizeTildeImports(distRoot)(filePath, content),
    }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
        memory: resolve(import.meta.dirname, 'src/memory/index.ts'),
        testing: resolve(import.meta.dirname, 'src/testing/index.ts'),
        'adapter-tests': resolve(import.meta.dirname, 'src/adapter-tests/index.ts'),
        anchors: resolve(import.meta.dirname, 'src/integrity/anchors/index.ts'),
        destinations: resolve(import.meta.dirname, 'src/delivery/destinations/index.ts'),
        verify: resolve(import.meta.dirname, 'src/verify/index.ts'),
        cli: resolve(import.meta.dirname, 'src/cli/main.ts'),
        'cli-api': resolve(import.meta.dirname, 'src/cli/index.ts'),
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [/^node:/, 'vitest', '@standard-schema/spec', 'commander'],
    },
  },
});
