import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { tildeAlias } from '../../scripts/tilde-alias.ts';

function core(file: string): string {
  return resolve(import.meta.dirname, '../core/src', file);
}

export default defineConfig({
  plugins: [tildeAlias()],
  resolve: {
    // Test against core's source, so a core change needs no build first.
    alias: [
      { find: /^auditeur$/, replacement: core('index.ts') },
      { find: /^auditeur\/adapter-tests$/, replacement: core('adapter-tests/index.ts') },
      { find: /^auditeur\/cli$/, replacement: core('cli/index.ts') },
      { find: /^auditeur\/sql$/, replacement: core('sql/index.ts') },
      { find: /^auditeur\/sql\/cli$/, replacement: core('sql/cli/index.ts') },
      { find: /^auditeur\/testing$/, replacement: core('testing/index.ts') },
      {
        find: /^auditeur\/integrations\/better-auth$/,
        replacement: core('integrations/better-auth/index.ts'),
      },
    ],
  },
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
