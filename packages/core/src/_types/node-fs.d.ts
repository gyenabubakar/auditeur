// The file anchor and the CLI read and write files. Core has no Node types (ADR 006), so
// this declares just what they use.
declare module 'node:fs/promises' {
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function appendFile(path: string, data: string, encoding: 'utf8'): Promise<void>;
  export function mkdir(path: string, options: { recursive: true }): Promise<string | undefined>;
  export function writeFile(path: string, data: string): Promise<void>;
  export interface FileHandle {
    write(data: string): Promise<unknown>;
    close(): Promise<void>;
  }
  export function open(path: string, flags: 'w'): Promise<FileHandle>;
}

declare module 'node:path' {
  export function dirname(path: string): string;
  export function join(...parts: string[]): string;
  export function resolve(path: string): string;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
  export function fileURLToPath(url: URL): string;
}

declare module 'node:fs' {
  export function createReadStream(
    path: string,
    options: { encoding: 'utf8' },
  ): AsyncIterable<string>;
}
