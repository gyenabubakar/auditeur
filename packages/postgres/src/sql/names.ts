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
  holds: string;
  purges: string;
  erasures: string;
  certificates: string;
  purgeSteps: string;
  streams: string;
  alertStates: string;
  coalesce: string;
  intake: string;
  refuseChange: string;
  refuseDuplicate: string;
  createPartitions: string;
  refuseHoldChange: string;
  purge: string;
  dropPurged: string;
  purgeCleanup: string;
  purgeRanges: string;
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
  holds: 'auditeur_holds',
  purges: 'auditeur_purges',
  purgeSteps: 'auditeur_purge_steps',
  streams: 'auditeur_streams',
  alertStates: 'auditeur_alert_states',
  coalesce: 'auditeur_coalesce',
  intake: 'auditeur_intake',
  erasures: 'auditeur_erasures',
  certificates: 'auditeur_certificates',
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
    holds: qualify(TABLES.holds),
    purges: qualify(TABLES.purges),
    erasures: qualify(TABLES.erasures),
    certificates: qualify(TABLES.certificates),
    purgeSteps: qualify(TABLES.purgeSteps),
    streams: qualify(TABLES.streams),
    alertStates: qualify(TABLES.alertStates),
    coalesce: qualify(TABLES.coalesce),
    intake: qualify(TABLES.intake),
    refuseChange: qualify('auditeur_refuse_change'),
    refuseDuplicate: qualify('auditeur_refuse_duplicate'),
    createPartitions: qualify('auditeur_create_partitions'),
    refuseHoldChange: qualify('auditeur_refuse_hold_change'),
    purge: qualify('auditeur_purge'),
    dropPurged: qualify('auditeur_drop_purged'),
    purgeCleanup: qualify('auditeur_purge_cleanup'),
    purgeRanges: qualify('auditeur_purge_ranges'),
  };
}
