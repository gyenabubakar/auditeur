import { audit } from '#lib/server/audit/audit.ts';

// A long-running server seals in the background. A serverless app would call
// `audit.seal()` from a cron job instead, or run `npx auditeur seal --watch`.
export function init(): void {
  audit.startSealer({ intervalMs: 1000 });
}
