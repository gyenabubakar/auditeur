#!/usr/bin/env node
import { AuditError } from 'auditeur';
import { processIo, run } from './commands.ts';

try {
  process.exitCode = await run(process.argv.slice(2), processIo());
} catch (error) {
  // An error Auditeur raised on purpose is shown without a stack trace.
  const message =
    error instanceof AuditError ? error.message : String((error as Error).stack ?? error);

  process.stderr.write(`auditeur: ${message}\n`);
  process.exitCode = 1;
}
