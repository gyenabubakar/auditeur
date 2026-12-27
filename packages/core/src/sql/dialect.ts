import type { NewEntry } from '~/adapter.ts';
import type { Row, SqlExecutor } from './executor.ts';
import type { TableKey } from './tables.ts';

/** One of the adapter's queries, by file and name. Each database has its own SQL for it. */
export interface Op {
  file: 'delivery' | 'health' | 'integrity' | 'keys' | 'lifecycle' | 'read' | 'seal' | 'write';
  name: string;
  /** Text for the query's `{{x}}` parts, such as a filter's conditions. */
  values?: Record<string, string>;
}

function ops(file: Op['file']) {
  return (name: string, values?: Record<string, string>): Op =>
    values === undefined ? { file, name } : { file, name, values };
}

export const DELIVERY = ops('delivery');
export const HEALTH = ops('health');
export const INTEGRITY = ops('integrity');
export const KEYS = ops('keys');
export const LIFECYCLE = ops('lifecycle');
export const READ = ops('read');
export const SEAL = ops('seal');
export const WRITE = ops('write');

/** What every query needs: where to run it, and the database's SQL. */
export interface Ctx {
  dialect: SqlDialect;
  exec: SqlExecutor;
  run(op: Op, params: readonly unknown[]): Promise<Row[]>;
}

/** The parts of a filter's SQL that databases write differently. Parameters are `$1`-style. */
export interface FilterSql {
  /** When the entry happened, as its index has it. */
  time: string;
  /** The entry's country, as text. */
  country: string;
  /** A time parameter, ready to compare with `time`. */
  timeParam(param: string): string;
  /** The entry is older than the one at this time and ID. */
  olderThan(time: string, id: string): string;
  /** A whole-number parameter, ready to compare with a number. */
  integerParam(param: string): string;
  /** `column` is one of the list, a JSON parameter. */
  oneOf(column: string, list: string): string;
  /** `column` matches the pattern, whose escape character is a backslash. */
  like(column: string, pattern: string): string;
  /** `column` matches one of the patterns in the list, a JSON parameter. */
  likeOneOf(column: string, list: string): string;
  /** The entry's changed fields and the list, a JSON parameter, have one in common. */
  changedOneOf(list: string): string;
}

export interface Column {
  name: string;
  /** As the database's catalog writes it. */
  type: string;
  notNull: boolean;
}

/** The tables the package expects, which `health()` compares with the database. */
export interface ExpectedSchema {
  version: number;
  /** The package to upgrade when the tables are newer than it knows. */
  packageName: string;
  /** The columns the adapter reads and writes. */
  columns: Record<TableKey, readonly Column[]>;
  /** The table's name, with the schema it is in if one was given. */
  nameOf(key: TableKey): string;
  /** The triggers that guard an insert-only table, or the holds. */
  triggersOf(key: TableKey): readonly string[];
}

/** An entry to write. */
export interface EntryInput {
  entry: NewEntry;
  /** For an entry copied from an outbox: when it was recorded there. */
  recordedAt?: string;
  /** Write its directory rows. */
  withDirectory: boolean;
}

export interface WriteOptions {
  /** Put the entries in the sealer's queue. */
  queue: boolean;
  /**
   * The entries come from an outbox: leave out those already stored, and the directory rows of
   * people erased after the entry was written, whose email must not find them again.
   */
  copied: boolean;
}

/** An entry that was written, by its place in the list. */
export interface Written {
  ord: number;
  recordedAt: string;
}

export interface PurgeRef {
  tenantId: string;
  purgeId: string;
}

/** A partition a purge left whole, to drop in a transaction of its own. */
export interface PurgedPartition {
  name: string;
  rows: number;
}

/** Which part of a purge record's sequences to clean up. */
export interface CleanUpPage {
  from: number;
  limit: number;
}

export interface CleanUpBatch {
  /** The sequence the next batch starts at, or `null` when the record is done. */
  next: number | null;
  entries: string[];
  subjects: string[];
}

/** What one SQL database does its own way. The rest of the adapter is the same for all. */
export interface SqlDialect {
  readonly filter: FilterSql;
  /** The SQL of a query, for one that is part of another. */
  text(op: Op): string;
  run(exec: SqlExecutor, op: Op, params: readonly unknown[]): Promise<Row[]>;
  /** The `code` of a deadlock error: the transaction rolled back, and may run again. */
  readonly deadlockCode: string | null;
  /** See `AdapterCapabilities`. */
  readonly singleWriter?: boolean;
  readonly schema: ExpectedSchema;
  /** What is wrong with the server or its settings, before the tables are looked at. */
  problems?(ctx: Ctx): Promise<string[]>;
  /**
   * Writes entries with their idempotency claims, subject refs and directory rows: all or none,
   * even inside the app's transaction. Leaves out an entry whose idempotency key is taken.
   */
  write(ctx: Ctx, entries: readonly EntryInput[], options: WriteOptions): Promise<Written[]>;
  /** Deletes the entries a stored purge record lists. */
  purge(ctx: Ctx, ref: PurgeRef): Promise<{ deleted: number; partitions: PurgedPartition[] }>;
  /** Drops the partitions `purge` left whole, and marks the record's delete step done. */
  dropPurged(
    ctx: Ctx,
    ref: PurgeRef,
    partitions: readonly PurgedPartition[],
  ): Promise<{ rows: number; partitions: number }>;
  /** Cleans up one batch of what a purge left behind: see `DatabaseAdapter.cleanUpPurges`. */
  purgeCleanup(ctx: Ctx, ref: PurgeRef, page: CleanUpPage): Promise<CleanUpBatch>;
}

export function contextOf(dialect: SqlDialect, exec: SqlExecutor): Ctx {
  return { dialect, exec, run: (op, params) => dialect.run(exec, op, params) };
}
