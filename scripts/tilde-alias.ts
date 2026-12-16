import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Resolves `~/x` to `<package>/src/x`, where `<package>` is the package of the importing file.
 * A plain alias cannot do this: when one package's tests load another's source, each file's
 * `~` must point at its own package.
 */
export function tildeAlias(): Plugin {
  const roots = new Map<string, string>();

  function packageRoot(file: string): string {
    let dir = dirname(file);
    const start = dir;

    while (!existsSync(join(dir, 'package.json'))) {
      const parent = dirname(dir);

      if (parent === dir) throw new Error(`No package.json above ${start}`);

      dir = parent;
    }

    return dir;
  }

  return {
    name: 'auditeur:tilde-alias',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.startsWith('~/') || importer === undefined) return null;

      const dir = dirname(importer);
      let root = roots.get(dir);

      if (root === undefined) {
        root = packageRoot(importer);
        roots.set(dir, root);
      }

      return this.resolve(join(root, 'src', source.slice(2)), importer, {
        ...options,
        skipSelf: true,
      });
    },
  };
}
