import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    // Remote functions are the audit log's source: still experimental in SvelteKit 3.
    sveltekit({ adapter: adapter(), experimental: { remoteFunctions: true } }),
  ],
  // The same port as `docker compose up`, so BETTER_AUTH_URL is right for both.
  server: { port: 3000, strictPort: true },
});
