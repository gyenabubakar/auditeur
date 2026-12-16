// The CLI runs on Node only. Core has no Node types (ADR 006), so this declares just what the
// CLI uses.
interface NodeOutput {
  write(text: string, done?: () => void): boolean;
}

interface NodeProcess {
  argv: string[];
  cwd(): string;
  env: Record<string, string | undefined>;
  exitCode: number | undefined;
  exit(code: number): never;
  stdout: NodeOutput;
  stderr: NodeOutput;
}

declare const process: NodeProcess;
