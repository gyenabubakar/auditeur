import type { AuditEntryDTO, AuditPageDTO, AuditSource } from 'auditeur';
import type { FilterAst } from 'auditeur/filter';

interface QueryCall {
  filter: FilterAst;
  cursor?: string | null | undefined;
  limit: number;
  locale?: string | undefined;
}

/** An entry with only the fields the state reads. */
export function entry(id: string): AuditEntryDTO {
  return { id } as AuditEntryDTO;
}

interface Pending {
  call: QueryCall;
  resolve(page: AuditPageDTO): void;
  reject(error: unknown): void;
}

/** A source whose queries wait until the test answers them, in any order. */
export function manualSource(): AuditSource & { pending: Pending[] } {
  const pending: Pending[] = [];

  return {
    pending,
    query(call) {
      return new Promise((resolve, reject) => {
        pending.push({ call, resolve, reject });
      });
    },
  };
}
