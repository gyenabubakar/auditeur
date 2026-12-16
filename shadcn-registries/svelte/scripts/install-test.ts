/**
 * Installs the blocks the way a user does, with `shadcn-svelte add`, into a fresh SvelteKit
 * app and a fresh plain Svelte + Vite app with no SvelteKit. Then it typechecks and builds
 * each app and runs the block tests in it, against `auditeur` and `@auditeur/svelte` packed
 * as they would be published.
 *
 * Needs the packages and the registry built (`pnpm build` here and at the root), Chromium
 * from this package's Playwright, and npm. Set KEEP=1 to keep the apps for a look.
 */
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { AddressInfo } from 'node:net';

const SV = 'sv@1.9.0';
const CREATE_VITE = 'vite@9.4.0';
const SHADCN = 'shadcn-svelte@1.8.2';

const here = new URL('../', import.meta.url).pathname;
const repo = join(here, '../../');
const own = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')) as {
  devDependencies: Record<string, string>;
};
const testTools = [
  'vitest',
  '@vitest/browser-playwright',
  'playwright',
  'vitest-browser-svelte',
  'axe-core',
];
const work = mkdtempSync(join(tmpdir(), 'auditeur-install-'));
const tarballs = join(work, 'tarballs');

interface App {
  name: string;
  /** Scaffolds the app in `dir`, ready for `shadcn-svelte init`. */
  create(dir: string): Promise<void>;
  css: string;
  /** The app's alias for src/lib. */
  lib: string;
  ui: string;
  tsconfig: string;
  /** The vitest config's `resolve` option, as code. */
  resolve: string;
  /** Runs before svelte-check. */
  sync?: string[];
  /** Writes a page that uses the blocks, so the build bundles them. */
  page(dir: string, svelte: string): void;
  /** Checks the build's output, after `vite build`. */
  checkBuild(dir: string): void;
}

/** A page with both roots, the way an app uses them. */
function pageSource(lib: string): string {
  return `<script lang="ts">
  import type { AuditSource, AuditStreamsSource } from 'auditeur';
  import * as AuditLog from '${lib}/components/audit-log/index.js';
  import * as AuditStreams from '${lib}/components/audit-streams/index.js';

  const source: AuditSource = { query: async () => ({ entries: [], nextCursor: null }) };
  const streams: AuditStreamsSource = {
    list: async () => [],
    create: async () => {
      throw new Error('Not in this page');
    },
    update: async () => {
      throw new Error('Not in this page');
    },
    pause: async () => {},
    resume: async () => {},
    remove: async () => {},
    test: async () => ({ ok: true }),
  };
</script>

<AuditLog.Root {source}>
  <AuditLog.Toolbar>
    <AuditLog.Filter />
    <AuditLog.Presets />
  </AuditLog.Toolbar>
  <AuditLog.Table>
    <AuditLog.Column field="occurredAt" />
    <AuditLog.Column field="description" />
  </AuditLog.Table>
  <AuditLog.Detail />
  <AuditLog.Pagination />
</AuditLog.Root>

<AuditStreams.Root source={streams}>
  <AuditStreams.Status />
  <AuditStreams.List />
  <AuditStreams.Create>
    <AuditStreams.Destination type="webhook" />
    <AuditStreams.Filter />
  </AuditStreams.Create>
</AuditStreams.Root>
`;
}

interface Command {
  command: string;
  args: string[];
  cwd: string;
  /** Answers yes to the yes/no questions the command asks. */
  answerYes?: boolean;
}

// Async, so the registry server in this process can answer while a command runs.
function exec(command: Command): Promise<void> {
  const { args, cwd } = command;

  console.log(`\n$ ${command.command} ${args.join(' ')}`);

  return new Promise((resolve, reject) => {
    const child = spawn(command.command, args, { cwd, stdio: ['pipe', 'pipe', 'inherit'] });

    child.stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);

      if (command.answerYes && chunk.toString().includes('Continue?')) child.stdin.write('y\n');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command.command} ${args.join(' ')} failed in ${cwd}`));
    });
  });
}

function run(command: string, args: string[], cwd: string): Promise<void> {
  return exec({ command, args, cwd });
}

function edit(file: string, change: (text: string) => string): void {
  writeFileSync(file, change(readFileSync(file, 'utf8')));
}

const pathsOption = '"paths": { "$lib": ["./src/lib"], "$lib/*": ["./src/lib/*"] },';

const apps: App[] = [
  {
    name: 'sveltekit',
    create: async (dir) => {
      await run(
        'npx',
        [
          '-y',
          SV,
          'create',
          dir,
          '--template',
          'minimal',
          '--types',
          'ts',
          '--add',
          'tailwindcss=plugins:none',
          '--install',
          'npm',
        ],
        repo,
      );
      await run('npx', ['svelte-kit', 'sync'], dir);
    },
    css: 'src/routes/layout.css',
    lib: '#lib',
    ui: '#lib/components/ui',
    tsconfig: 'tsconfig.json',
    // `#lib` comes from package.json `imports`, which Vite reads itself.
    resolve: '{}',
    sync: ['svelte-kit', 'sync'],
    // Prerendered, so the build renders the blocks on the server.
    page: (dir, svelte) => {
      writeFileSync(join(dir, 'src/routes/+page.svelte'), svelte);
      writeFileSync(join(dir, 'src/routes/+page.ts'), 'export const prerender = true;\n');
    },
    checkBuild: (dir) => {
      const html = readFileSync(
        join(dir, '.svelte-kit/output/prerendered/pages/index.html'),
        'utf8',
      );

      // What renders before any data loads: the streams list waits for the browser.
      for (const text of ['aria-label="Audit log"', 'role="combobox"', 'Create stream']) {
        if (!html.includes(text)) throw new Error(`The prerendered page has no ${text}`);
      }
    },
  },
  {
    name: 'vite',
    // shadcn-svelte's manual setup for Vite: Tailwind, and a `$lib` alias in both tsconfigs and Vite.
    create: async (dir) => {
      await run(
        'npm',
        [
          'create',
          '-y',
          CREATE_VITE,
          basename(dir),
          '--',
          '--template',
          'svelte-ts',
          '--no-interactive',
        ],
        dirname(dir),
      );
      await run('npm', ['install'], dir);
      await run(
        'npm',
        [
          'install',
          '-D',
          `tailwindcss@${own.devDependencies.tailwindcss}`,
          `@tailwindcss/vite@${own.devDependencies['@tailwindcss/vite']}`,
        ],
        dir,
      );
      writeFileSync(join(dir, 'src/app.css'), '@import "tailwindcss";\n');
      writeFileSync(
        join(dir, 'vite.config.ts'),
        `import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  resolve: { alias: { $lib: new URL('./src/lib', import.meta.url).pathname } },
});
`,
      );

      edit(join(dir, 'tsconfig.json'), (text) =>
        text.replace(
          '"files": [],',
          `"files": [],\n  "compilerOptions": { ${pathsOption.slice(0, -1)} },`,
        ),
      );
      edit(join(dir, 'tsconfig.app.json'), (text) =>
        text.replace('"compilerOptions": {', `"compilerOptions": {\n    ${pathsOption}`),
      );
    },
    css: 'src/app.css',
    lib: '$lib',
    // Not shadcn's default, so the test fails if the blocks keep their own ui path.
    ui: '$lib/ui',
    tsconfig: 'tsconfig.app.json',
    resolve: "{ alias: { $lib: new URL('./src/lib', import.meta.url).pathname } }",
    page: (dir, svelte) => writeFileSync(join(dir, 'src/App.svelte'), svelte),
    checkBuild: (dir) => {
      const bundle = readdirSync(join(dir, 'dist/assets')).filter((file) => file.endsWith('.js'));

      if (
        !bundle.some((file) =>
          readFileSync(join(dir, 'dist/assets', file), 'utf8').includes('Create stream'),
        )
      ) {
        throw new Error('The build did not bundle the blocks');
      }
    },
  },
];

/** Copies the block tests and their helpers into the app, pointing them at the installed blocks. */
function copyTests(app: App, dir: string): void {
  const target = join(dir, 'src/lib/_test');
  // Files only: failed runs leave screenshot folders named after the spec.
  const sources = [
    ...readdirSync(join(here, 'src/lib/_test'), { withFileTypes: true }),
    ...readdirSync(join(here, 'src/lib/registry'), { withFileTypes: true, recursive: true }).filter(
      (entry) => entry.name.endsWith('.spec.ts'),
    ),
  ]
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

  mkdirSync(target, { recursive: true });

  for (const source of sources) {
    const name = source.split('/').at(-1) as string;
    const text = readFileSync(source, 'utf8')
      .replaceAll('$lib/registry/', `${app.lib}/components/`)
      .replaceAll('$lib/_test/', './')
      .replaceAll("'$lib/../app.css'", `'${join(dir, app.css)}'`);

    // The specs use Vitest's browser types, which the app's tsconfig does not load.
    const types = '/// <reference types="@vitest/browser-playwright" />\n';

    writeFileSync(join(target, name), name.endsWith('.spec.ts') ? types + text : text);
  }

  writeFileSync(
    join(dir, 'vitest.config.ts'),
    `import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  resolve: ${app.resolve},
  test: {
    include: ['src/**/*.spec.ts'],
    browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
  },
});
`,
  );
}

/** Points the app at the packed packages, adds the test tools, and installs. */
function install(dir: string): Promise<void> {
  edit(join(dir, 'package.json'), (text) => {
    const pkg = JSON.parse(text) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    // `add` writes the packages to devDependencies, and to dependencies too.
    for (const file of readdirSync(tarballs)) {
      const name = file.startsWith('auditeur-svelte-') ? '@auditeur/svelte' : 'auditeur';
      const spec = `file:${join(tarballs, file)}`;

      for (const list of [pkg.dependencies, pkg.devDependencies]) {
        if (list[name] !== undefined) list[name] = spec;
      }
    }

    for (const tool of testTools) pkg.devDependencies[tool] = own.devDependencies[tool] as string;

    return `${JSON.stringify(pkg, null, 2)}\n`;
  });

  return run('npm', ['install'], dir);
}

async function testApp(app: App, registry: string): Promise<void> {
  const dir = join(work, app.name);
  const lib = app.lib;

  await app.create(dir);
  await exec({
    command: 'npx',
    args: [
      '-y',
      SHADCN,
      'init',
      '-c',
      dir,
      '--preset',
      'vega',
      '--base-color',
      'neutral',
      '--css',
      app.css,
      '--lib-alias',
      lib,
      '--components-alias',
      `${lib}/components`,
      '--utils-alias',
      `${lib}/utils`,
      '--hooks-alias',
      `${lib}/hooks`,
      '--ui-alias',
      app.ui,
    ],
    cwd: work,
    answerYes: true,
  });
  // The packages are not on npm yet, so `add` only writes the dependencies and `install` points them at the tarballs.
  await run(
    'npx',
    [
      '-y',
      SHADCN,
      'add',
      '-c',
      dir,
      '-y',
      '--no-deps-install',
      `${registry}/audit-log.json`,
      `${registry}/audit-streams.json`,
    ],
    work,
  );
  await install(dir);

  if (app.name === 'vite' && existsSync(join(dir, 'node_modules/@sveltejs/kit'))) {
    throw new Error('SvelteKit was installed into the plain Vite app');
  }

  copyTests(app, dir);
  app.page(dir, pageSource(lib));

  if (app.sync) await run('npx', app.sync, dir);

  await run('npx', ['svelte-check', '--tsconfig', `./${app.tsconfig}`, '--fail-on-warnings'], dir);
  await run('npx', ['vite', 'build'], dir);
  app.checkBuild(dir);
  await run('npx', ['vitest', 'run'], dir);
}

const dist = join(here, 'dist');
const server = createServer((request, response) => {
  const file = join(dist, new URL(request.url ?? '/', 'http://x').pathname);

  if (!file.startsWith(dist) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, { 'content-type': 'application/json' }).end(readFileSync(file));
});

try {
  if (!existsSync(join(dist, 'r/svelte/audit-log.json'))) {
    throw new Error('Build the registry first: pnpm build');
  }

  mkdirSync(tarballs);
  await run('pnpm', ['pack', '--pack-destination', tarballs], join(repo, 'packages/core'));
  await run('pnpm', ['pack', '--pack-destination', tarballs], join(repo, 'packages/svelte'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}/r/svelte`;
  // APP=vite or APP=sveltekit runs one.
  const chosen = apps.filter(
    (app) => process.env.APP === undefined || process.env.APP === app.name,
  );

  if (chosen.length === 0) {
    throw new Error(`APP must be one of: ${apps.map((app) => app.name).join(', ')}`);
  }

  for (const app of chosen) await testApp(app, registry);

  console.log(
    `\nThe blocks install, typecheck, build and pass their tests in: ${chosen.map((app) => app.name).join(', ')}`,
  );
} finally {
  server.close();

  if (process.env.KEEP) console.log(`Kept in ${work}`);
  else rmSync(work, { recursive: true, force: true });
}
