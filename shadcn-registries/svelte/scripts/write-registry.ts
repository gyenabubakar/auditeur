import { readdirSync, writeFileSync } from 'node:fs';

/**
 * Writes registry.json from the block folders, so a new file can't be left out of a block.
 * Each item lists every file in src/lib/registry/<name>/ but the tests and stories.
 */
interface Item {
  name: string;
  title: string;
  description: string;
  registryDependencies: string[];
  dependencies: string[];
}

const items: Item[] = [
  {
    name: 'audit-shared',
    title: 'Audit shared',
    description: 'The filter input and the child list the audit blocks share.',
    registryDependencies: ['input'],
    dependencies: ['@auditeur/svelte'],
  },
  {
    name: 'audit-log',
    title: 'Audit log',
    description:
      'An audit log screen: a filter, saved questions, export, a table that stays fast with long lists, and a detail sheet with a before and after view of each change.',
    registryDependencies: [
      './audit-shared.json',
      'badge',
      'button',
      'popover',
      'sheet',
      'skeleton',
      'table',
    ],
    dependencies: [
      '@auditeur/svelte',
      'auditeur',
      '@tanstack/virtual-core@^3.19.18',
      '@lucide/svelte',
    ],
  },
  {
    name: 'audit-streams',
    title: 'Audit log streams',
    description:
      'Lets a customer send their own audit log to a webhook, Datadog, Splunk, S3 or OpenTelemetry: create, pause, test and remove streams, and see which ones fail.',
    registryDependencies: ['./audit-shared.json', 'badge', 'button', 'input', 'table'],
    dependencies: ['@auditeur/svelte', 'auditeur'],
  },
];

const root = new URL('../', import.meta.url);

function filesOf(name: string) {
  return readdirSync(new URL(`src/lib/registry/${name}/`, root), { withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.(spec|stories)\./.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((file) => ({
      path: `src/lib/registry/${name}/${file}`,
      type: 'registry:component',
      target: `${name}/${file}`,
    }));
}

const registry = {
  $schema: 'https://shadcn-svelte.com/schema/registry.json',
  name: 'auditeur',
  homepage: 'https://auditeur.dev',
  // The build turns these paths into tokens that `shadcn-svelte add` swaps for the app's own aliases.
  aliases: { ui: '$lib/components/ui', utils: '$lib/utils' },
  items: items.map((item) => ({
    ...item,
    type: item.name === 'audit-shared' ? 'registry:component' : 'registry:block',
    files: filesOf(item.name),
  })),
};

writeFileSync(new URL('registry.json', root), `${JSON.stringify(registry, null, 2)}\n`);
