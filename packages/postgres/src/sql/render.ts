import { queries as queriesFor } from 'auditeur/sql';
import type { Queries } from 'auditeur/sql';
import type { Names } from './names.ts';

/** The `{{name}}` values every query can use: the qualified table and function names. */
export function placeholders(n: Names): Record<string, string> {
  return {
    events: n.events,
    pending: n.pending,
    seals: n.seals,
    heads: n.heads,
    keys: n.keys,
    subjects: n.subjects,
    subject_refs: n.subjectRefs,
    idempotency: n.idempotency,
    meta: n.meta,
    checkpoints: n.checkpoints,
    receipts: n.receipts,
    holds: n.holds,
    purges: n.purges,
    erasures: n.erasures,
    certificates: n.certificates,
    refuse_change: n.refuseChange,
    refuse_duplicate: n.refuseDuplicate,
    create_partitions: n.createPartitions,
    refuse_hold_change: n.refuseHoldChange,
    purge: n.purge,
    drop_purged: n.dropPurged,
    purge_cleanup: n.purgeCleanup,
    purge_steps: n.purgeSteps,
    streams: n.streams,
    alert_states: n.alertStates,
    coalesce: n.coalesce,
    intake: n.intake,
    purge_ranges: n.purgeRanges,
  };
}

/** Loads a file of named queries, to render for a set of table names. */
export function queries(file: string): Queries<Names> {
  return queriesFor(file, placeholders);
}
