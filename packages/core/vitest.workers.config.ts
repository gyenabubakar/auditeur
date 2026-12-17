import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { tildeAlias } from '../../scripts/tilde-alias.ts';

// Runs the same specs inside workerd, the Cloudflare Workers runtime. `nodejs_compat` is on
// because that is how apps run core there (it needs `node:async_hooks`).
export default defineConfig({
  plugins: [
    tildeAlias(),
    cloudflareTest({
      miniflare: {
        compatibilityDate: '2026-12-01',
        compatibilityFlags: ['nodejs_compat'],
        r2Buckets: ['ANCHORS'],
      },
    }),
  ],
  test: {
    include: ['src/**/*.spec.ts'],
    // These drive real agent SDKs over Node's HTTP server and streams, which workerd has not.
    exclude: [
      'src/integrations/mcp/**',
      'src/integrations/ai-sdk.spec.ts',
      'src/integrations/openai-agents.spec.ts',
      'src/integrations/mastra.spec.ts',
      'src/integrations/langgraph.spec.ts',
      // Reads the source from disk with the TypeScript compiler, which is too big for workerd.
      'src/no-top-level-await.spec.ts',
    ],
  },
});
