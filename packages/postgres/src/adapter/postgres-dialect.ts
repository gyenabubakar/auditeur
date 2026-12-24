import { toBase64, WRITE } from 'auditeur/sql';
import type {
  CleanUpBatch,
  Ctx,
  EntryInput,
  FilterSql,
  Op,
  PurgedPartition,
  SqlDialect,
} from 'auditeur/sql';
import { QUERIES } from '~/sql/query-files.ts';
import { COLUMNS, SCHEMA_VERSION } from '~/sql/schema.ts';
import type { Names } from '~/sql/names.ts';

/** When the entry happened. The same expression as the time index, so the index is used. */
const TIME = 'coalesce(e.occurred_at, e.recorded_at)';

function textArray(list: string): string {
  return `array(select jsonb_array_elements_text(${list}::jsonb))`;
}

const FILTER: FilterSql = {
  time: TIME,
  country: 'e.country::text',
  timeParam: (param) => `${param}::timestamptz`,
  olderThan: (time, id) => `(${TIME}, e.id) < (${time}, ${id})`,
  integerParam: (param) => `${param}::bigint`,
  oneOf: (column, list) => `${column} = any(${textArray(list)})`,
  like: (column, pattern) => `${column} like ${pattern}`,
  likeOneOf: (column, list) => `${column} like any(${textArray(list)})`,
  changedOneOf: (list) => `e.changed_fields && ${textArray(list)}`,
};

export function postgresDialect(n: Names): SqlDialect {
  function text(op: Op): string {
    return QUERIES[op.file](n, op.name, op.values);
  }

  /** Calls one of the purge functions, which return JSON. */
  async function call<T>(ctx: Ctx, fn: string, params: readonly unknown[]): Promise<T> {
    const [row] = await ctx.run({ file: 'lifecycle', name: fn }, params);

    return JSON.parse(row!.result!) as T;
  }

  return {
    filter: FILTER,
    text,
    run: (exec, op, params) => exec.query(text(op), params),
    deadlockCode: '40P01',

    schema: {
      version: SCHEMA_VERSION,
      packageName: '@auditeur/postgres',
      columns: COLUMNS,
      nameOf: (key) => n[key],
      triggersOf: (key) => [
        key === 'holds' ? 'auditeur_release_only' : 'auditeur_insert_only',
        'auditeur_no_truncate',
      ],
    },

    /** One statement, one round trip. A repeated claim is `on conflict do nothing`. */
    async write(ctx, entries, options) {
      let fresh = '';
      let erased = '';

      if (options.copied) {
        fresh = ` and not exists (select 1 from ${n.events} e where e.tenant_id = x.tenant_id and e.id = x.id)`;
        erased = ` and not exists (select 1 from ${n.erasures} x where x.tenant_id = c.tenant_id and x.subject_id = d.subject_id and x.erased_at >= c.ts)`;
      }

      const rows = await ctx.run(
        WRITE('insert', { fresh, erased, ...(options.queue ? {} : { queue: '' }) }),
        [JSON.stringify(entries.map(toInput))],
      );

      return rows.map((row) => ({ ord: Number(row.ord), recordedAt: row.recorded_at! }));
    },

    purge: (ctx, ref) =>
      call<{ deleted: number; partitions: PurgedPartition[] }>(ctx, 'run_purge', [
        ref.tenantId,
        ref.purgeId,
      ]),

    dropPurged: (ctx, ref, partitions) =>
      call<{ rows: number; partitions: number }>(ctx, 'drop_purged', [
        ref.tenantId,
        ref.purgeId,
        JSON.stringify(partitions),
      ]),

    purgeCleanup: (ctx, ref, page) =>
      call<CleanUpBatch>(ctx, 'purge_cleanup', [
        ref.tenantId,
        ref.purgeId,
        String(page.from),
        String(page.limit),
      ]),
  };
}

function toInput(input: EntryInput, ord: number): Record<string, unknown> {
  const { entry, recordedAt, withDirectory } = input;
  const { index } = entry;

  return {
    ord,
    tenant_id: entry.tenantId,
    id: entry.id,
    format: entry.format,
    body: toBase64(entry.body),
    body_hash: entry.bodyHash,
    action: index.action,
    actor_type: index.actorType,
    actor_id: index.actorId,
    affected_user_id: index.affectedUserId,
    target_type: index.targetType,
    target_id: index.targetId,
    outcome: index.outcome,
    changed_fields: index.changedFields,
    request_id: index.requestId,
    call_id: index.callId,
    agent_id: index.agentId,
    agent_name: index.agentName,
    country: index.country,
    occurred_at: index.occurredAt,
    idempotency_key: index.idempotencyKey,
    tier: index.tier,
    subjects: entry.subjects.map((ref) => ({ subject_id: ref.subjectId, role: ref.role })),
    directory: (withDirectory ? entry.directory : []).map((item) => ({
      subject_id: item.subjectId,
      email_hmac: item.emailHmac,
    })),
    ...(recordedAt === undefined ? {} : { recorded_at: recordedAt }),
  };
}
