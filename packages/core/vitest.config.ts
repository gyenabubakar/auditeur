import { defineConfig } from 'vitest/config';
import { tildeAlias } from '../../scripts/tilde-alias.ts';

export default defineConfig({
  plugins: [tildeAlias()],
  test: {
    include: ['src/**/*.spec.ts'],
  },
});
