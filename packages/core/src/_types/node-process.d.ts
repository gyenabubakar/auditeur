// The CLI runs on Node only. Core has no Node types (ADR 006), so this declares just what the
// CLI uses.
interface NodeOutput {
  write(text: string): boolean;
}

interface NodeProcess {
  argv: string[];
  cwd(): string;
  exitCode: number | undefined;
  stdout: NodeOutput;
  stderr: NodeOutput;
}

declare const process: NodeProcess;
