import { AuditConfigError } from 'auditeur';

/** Every name Auditeur creates in the database, qualified by the Postgres schema if given. */
export interface Names {
  /** The Postgres schema, or `null` to use the connection's `search_path`. */
  schema: string | null;
  events: string;
  pending: string;
  seals: string;
  heads: string;
  keys: string;
  subjects: string;
  subjectRefs: string;
  idempotency: string;
  meta: string;
  checkpoints: string;
  receipts: string;
  refuseChange: string;
  refuseDuplicate: string;
  createPartitions: string;
}

export const TABLES = {
  events: 'auditeur_events',
  pending: 'auditeur_pending',
  seals: 'auditeur_seals',
  heads: 'auditeur_chain_heads',
  keys: 'auditeur_keys',
  subjects: 'auditeur_subjects',
  subjectRefs: 'auditeur_subject_refs',
  idempotency: 'auditeur_idempotency',
  meta: 'auditeur_meta',
  checkpoints: 'auditeur_checkpoints',
  receipts: 'auditeur_anchor_receipts',
} as const;

export type TableKey = keyof typeof TABLES;

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Names for a Postgres schema. Only lowercase names are allowed, so every name can be written
 * the same way quoted or not, by Auditeur, by migrators and by hand.
 */
export function namesFor(schema: string | null = null): Names {
  if (schema !== null && !IDENTIFIER.test(schema)) {
    throw new AuditConfigError(
      `schema must be a lowercase Postgres name of letters, digits and _, not "${schema}"`,
    );
  }

  function qualify(name: string): string {
    return schema === null ? name : `${schema}.${name}`;
  }

  return {
    schema,
    events: qualify(TABLES.events),
    pending: qualify(TABLES.pending),
    seals: qualify(TABLES.seals),
    heads: qualify(TABLES.heads),
    keys: qualify(TABLES.keys),
    subjects: qualify(TABLES.subjects),
    subjectRefs: qualify(TABLES.subjectRefs),
    idempotency: qualify(TABLES.idempotency),
    meta: qualify(TABLES.meta),
    checkpoints: qualify(TABLES.checkpoints),
    receipts: qualify(TABLES.receipts),
    refuseChange: qualify('auditeur_refuse_change'),
    refuseDuplicate: qualify('auditeur_refuse_duplicate'),
    createPartitions: qualify('auditeur_create_partitions'),
  };
}
