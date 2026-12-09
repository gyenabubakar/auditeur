import { jsonValue } from './describe.ts';
import type { QueryPage } from './read.ts';
import type { AuditEntryView } from './view.ts';

/** An entry as plain JSON, safe to send from a server to a browser. */
export type AuditEntryDTO = AuditEntryView;

export interface AuditPageDTO {
  entries: AuditEntryDTO[];
  nextCursor: string | null;
}

/**
 * The entry as plain JSON. A view already is, unless an upcast put a value JSON cannot hold
 * into it: dates become ISO strings and big integers strings, as in an export.
 */
export function toDTO(entry: AuditEntryView): AuditEntryDTO {
  return jsonValue(entry) as unknown as AuditEntryDTO;
}

export function toDTOPage(page: QueryPage): AuditPageDTO {
  return { entries: page.entries.map(toDTO), nextCursor: page.nextCursor };
}
