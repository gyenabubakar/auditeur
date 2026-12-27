/** Auditeur's tables, which have the same names and columns in every SQL database. */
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

/**
 * Tables made insert-only by triggers. Entries can still be deleted, by a purge only; holds can
 * be released.
 */
export const INSERT_ONLY: readonly TableKey[] = [
  'events',
  'seals',
  'checkpoints',
  'receipts',
  'purges',
  'erasures',
  'certificates',
  'purgeSteps',
];

/**
 * With split storage, which database: `app` keeps what a write needs (the outbox, the keys and
 * the coalescing counters), `log` keeps everything else. `null`: one database keeps it all.
 */
export type StorageSide = 'app' | 'log';

const APP_TABLES: readonly TableKey[] = ['keys', 'coalesce', 'intake'];

/** The tables of a database: every one without split storage. Both sides have `meta`. */
export function tablesOf(storage: StorageSide | null): TableKey[] {
  const all = Object.keys(TABLES) as TableKey[];

  if (storage === null) return all;

  return all.filter((key) => key === 'meta' || APP_TABLES.includes(key) === (storage === 'app'));
}
