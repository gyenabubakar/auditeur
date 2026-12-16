import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { tildeAlias } from '../../scripts/tilde-alias.ts';

export default defineConfig({
  plugins: [tildeAlias(), svelte()],
  test: {
    // In a browser: in Node, Svelte compiles for the server, where effects never run.
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
    include: ['src/**/*.spec.ts', 'src/**/*.spec.svelte.ts'],
    alias: {
      '$app/state': new URL('./src/_test/app-state.svelte.ts', import.meta.url).pathname,
      '$app/navigation': new URL('./src/_test/app-navigation.ts', import.meta.url).pathname,
    },
  },
});
