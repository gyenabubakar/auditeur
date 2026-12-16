import { defineConfig } from 'vitest/config';
import { tildeAlias } from '../../scripts/tilde-alias.ts';

export default defineConfig({
  plugins: [tildeAlias()],
  test: {
    include: ['src/**/*.spec.ts'],
    // Workers-only specs need workerd's bindings: vitest.workers.config.ts runs them.
    exclude: ['src/**/*.workers.spec.ts'],
  },
});
