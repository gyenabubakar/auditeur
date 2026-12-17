// Core has no Node types (ADR 006), so this declares just what the CLI uses, and the
// getBuiltinModule that context.ts looks for on any runtime.
interface NodeOutput {
  write(text: string, done?: () => void): boolean;
}

interface NodeProcess {
  argv: string[];
  cwd(): string;
  env: Record<string, string | undefined>;
  exitCode: number | undefined;
  exit(code: number): never;
  /** Node 20.16 and 22.3 or later, Bun, Deno, and Workers with `nodejs_compat`. */
  getBuiltinModule?(id: string): unknown;
  once(signal: 'SIGINT' | 'SIGTERM', listener: () => void): void;
  stdout: NodeOutput;
  stderr: NodeOutput;
}

declare const process: NodeProcess;
