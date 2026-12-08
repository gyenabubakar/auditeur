import { parseCheckpoint } from '~/integrity/checkpoint.ts';
import type { Checkpoint } from '~/adapter.ts';
import type { Anchor } from '~/integrity/anchor.ts';

export interface FileAnchorOptions {
  /** An NDJSON file: one checkpoint per line, only ever appended to. */
  path: string;
  /** Defaults to `file`. */
  name?: string;
}

/**
 * Appends each checkpoint to a local file. For development, or for committing the file to a
 * git repository as a cheap anchor. Node, Bun and Deno only. The first copy of a checkpoint
 * in the file is the one that counts.
 */
export function fileAnchor(options: FileAnchorOptions): Anchor {
  async function* all(): AsyncGenerator<Checkpoint> {
    // oxlint-disable-next-line import/no-nodejs-modules -- this anchor is for Node, Bun and Deno
    const { readFile } = await import('node:fs/promises');
    let text: string;

    try {
      text = await readFile(options.path, 'utf8');
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return;

      throw error;
    }

    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;

      try {
        const checkpoint = parseCheckpoint(JSON.parse(line));

        if (checkpoint !== null) yield checkpoint;
      } catch {
        // A torn last line from a crash mid-write: skip it, as a reader of the file would.
      }
    }
  }

  async function* firstCopies(tenantId: string): AsyncGenerator<Checkpoint> {
    const seen = new Set<number>();

    for await (const checkpoint of all()) {
      if (checkpoint.tenantId !== tenantId || seen.has(checkpoint.sequence)) continue;

      seen.add(checkpoint.sequence);
      yield checkpoint;
    }
  }

  return {
    name: options.name ?? 'file',

    async publish(checkpoint) {
      // oxlint-disable-next-line import/no-nodejs-modules -- this anchor is for Node, Bun and Deno
      const { appendFile } = await import('node:fs/promises');

      await appendFile(options.path, `${JSON.stringify(checkpoint)}\n`, 'utf8');

      return null;
    },

    async fetch(tenantId, sequence) {
      for await (const checkpoint of firstCopies(tenantId)) {
        if (checkpoint.sequence === sequence) return checkpoint;
      }

      return null;
    },

    list: firstCopies,
  };
}
