// oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
import { resolve } from 'node:path';
// oxlint-disable-next-line import/no-nodejs-modules -- the command line runs on Node
import { pathToFileURL } from 'node:url';

/** The `file:` URL to import a `--config` path from. A path, not a URL: `#`, `?` and `C:\` stay part of it. */
export function moduleUrl(path: string): string {
  return pathToFileURL(resolve(path)).href;
}
