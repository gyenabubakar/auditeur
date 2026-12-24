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
        filter: resolve(import.meta.dirname, 'src/filter/index.ts'),
        schemas: resolve(import.meta.dirname, 'src/schemas/index.ts'),
        sql: resolve(import.meta.dirname, 'src/sql/index.ts'),
        'sql-cli': resolve(import.meta.dirname, 'src/sql/cli/index.ts'),
        cli: resolve(import.meta.dirname, 'src/cli/main.ts'),
        'cli-api': resolve(import.meta.dirname, 'src/cli/index.ts'),
        'events/auth': resolve(import.meta.dirname, 'src/catalog/auth.ts'),
        'events/members': resolve(import.meta.dirname, 'src/catalog/members.ts'),
        'events/api-keys': resolve(import.meta.dirname, 'src/catalog/api-keys.ts'),
        'events/impersonation': resolve(import.meta.dirname, 'src/catalog/impersonation.ts'),
        'events/workspace': resolve(import.meta.dirname, 'src/catalog/workspace.ts'),
        'events/data': resolve(import.meta.dirname, 'src/catalog/data.ts'),
        'events/incident': resolve(import.meta.dirname, 'src/catalog/incident.ts'),
        'events/users': resolve(import.meta.dirname, 'src/catalog/users.ts'),
        'events/teams': resolve(import.meta.dirname, 'src/catalog/teams.ts'),
        'events/roles': resolve(import.meta.dirname, 'src/catalog/roles.ts'),
        'events/agents': resolve(import.meta.dirname, 'src/catalog/agents.ts'),
        'integrations/better-auth': resolve(
          import.meta.dirname,
          'src/integrations/better-auth/index.ts',
        ),
        'integrations/better-auth-client': resolve(
          import.meta.dirname,
          'src/integrations/better-auth/client.ts',
        ),
        'integrations/stripe': resolve(import.meta.dirname, 'src/integrations/stripe.ts'),
        'integrations/polar': resolve(import.meta.dirname, 'src/integrations/polar.ts'),
        'integrations/agents': resolve(import.meta.dirname, 'src/integrations/agents/index.ts'),
        'integrations/mcp': resolve(import.meta.dirname, 'src/integrations/mcp/index.ts'),
        'integrations/ai-sdk': resolve(import.meta.dirname, 'src/integrations/ai-sdk.ts'),
        'integrations/openai-agents': resolve(
          import.meta.dirname,
          'src/integrations/openai-agents.ts',
        ),
        'packs/soc2': resolve(import.meta.dirname, 'src/packs/soc2.ts'),
        'packs/iso27001': resolve(import.meta.dirname, 'src/packs/iso27001.ts'),
        'packs/hipaa': resolve(import.meta.dirname, 'src/packs/hipaa.ts'),
        'packs/gdpr': resolve(import.meta.dirname, 'src/packs/gdpr.ts'),
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [
        /^node:/,
        'vitest',
        '@standard-schema/spec',
        'aws4fetch',
        'commander',
        'valibot',
        /^better-auth(\/|$)/,
        /^@modelcontextprotocol\//,
        /^@ai-sdk\//,
        /^@openai\/agents(\/|$)/,
        /^ai(\/|$)/,
      ],
    },
  },
});
