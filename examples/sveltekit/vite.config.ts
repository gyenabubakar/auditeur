import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() })],
  // The same port as `docker compose up`, so BETTER_AUTH_URL is right for both.
  server: { port: 3000, strictPort: true },
});
