import type { AuditStreamsText } from '@auditeur/svelte/translations';
import { getAuditStreamsView } from './context.js';

/**
 * The root's texts for the stream blocks. Call it while a block initializes. Each read goes to
 * the root's current `translation`, so the blocks follow when the app switches language.
 */
export function useText(): AuditStreamsText {
  const view = getAuditStreamsView();

  return new Proxy({} as AuditStreamsText, {
    get: (_target, key) => view.translation.streams[key as keyof AuditStreamsText],
  });
}

/** A destination type's name, or the type itself for one the translation doesn't name. */
export function destinationLabel(text: AuditStreamsText, type: string): string {
  return text.destinations[type]?.label ?? type;
}
