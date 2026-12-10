import type { AuditLogText } from '@auditeur/svelte/translations';
import { getAuditLogView } from './context.js';

/**
 * The root's texts for the log blocks. Call it while a block initializes. Each read goes to
 * the root's current `translation`, so the blocks follow when the app switches language.
 */
export function useText(): AuditLogText {
  const view = getAuditLogView();

  return new Proxy({} as AuditLogText, {
    get: (_target, key) => view.translation.log[key as keyof AuditLogText],
  });
}
