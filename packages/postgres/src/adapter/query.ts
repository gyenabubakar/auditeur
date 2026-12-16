import type { AdapterQuery, ResolvedFilter, StoredEntry, TimeRange } from 'auditeur';
import { READ } from '~/sql/query-files.ts';
import { toStoredEntry } from './sql.ts';
import type { Ctx } from './sql.ts';

/** When the entry happened. The same expression as the time index, so the index is used. */
const TIME = 'coalesce(e.occurred_at, e.recorded_at)';

/**
 * Builds the WHERE clause of a filtered query. Every value is a parameter, so the SQL text
 * depends only on which keys are present: the `pg` binding prepares each text once.
 */
export class Where {
  readonly params: unknown[];
  readonly conditions: string[] = [];

  constructor(tenantId: string, limit: number) {
    this.params = [tenantId, String(limit)];
  }

  /** The conditions `fn` adds, joined with `and`, taken out of this clause's own list. */
  collect(fn: () => void): string {
    const start = this.conditions.length;

    fn();

    const added = this.conditions.splice(start);

    return added.length === 0 ? 'true' : added.map((condition) => `(${condition})`).join(' and ');
  }

  param(value: unknown): string {
    this.params.push(value);

    return `$${this.params.length}`;
  }

  /** A list as a text array, sent as JSON so every driver passes it the same way. */
  list(values: readonly string[]): string {
    return `array(select jsonb_array_elements_text(${this.param(JSON.stringify(values))}::jsonb))`;
  }

  add(condition: string): void {
    this.conditions.push(condition);
  }

  /**
   * `column = value` for one value, which the planner reads best (it can then walk an index on
   * the value and the time in order); `column = any(values)` for several.
   */
  equals(column: string, values: readonly string[], operator = '='): string {
    if (values.length === 1) return `${column} ${operator} ${this.param(values[0])}`;

    return `${column} ${operator} any(${this.list(values)})`;
  }

  /** One of the values, or nothing can match when the list is empty. */
  anyOf(column: string, values: readonly string[] | undefined): void {
    if (values === undefined) return;

    this.add(values.length === 0 ? 'false' : this.equals(column, values));
  }

  get sql(): string {
    return this.conditions.map((condition) => `\n  and ${condition}`).join('');
  }
}

export async function query(ctx: Ctx, tenantId: string, q: AdapterQuery): Promise<StoredEntry[]> {
  const where = new Where(tenantId, q.limit);

  filterOn(where, q.filter);

  let order: string;

  if (q.order === 'sequence') {
    where.add('s.sequence is not null');

    if (q.after !== null && 'sequence' in q.after) {
      where.add(`s.sequence > ${where.param(String(q.after.sequence))}::bigint`);
    }

    order = 's.sequence';
  } else {
    if (q.after !== null && 'time' in q.after) {
      where.add(
        `(${TIME}, e.id) < (${where.param(q.after.time)}::timestamptz, ${where.param(q.after.id)})`,
      );
    }

    order = `${TIME} desc, e.id desc`;
  }

  const rows = await ctx.exec.query(
    READ(ctx.n, 'query', { where: where.sql, order }),
    where.params,
  );

  return rows.map(toStoredEntry);
}

export async function count(ctx: Ctx, tenantId: string, filter: ResolvedFilter): Promise<number> {
  const where = new Where(tenantId, 1);

  filterOn(where, filter);

  const [row] = await ctx.exec.query(READ(ctx.n, 'count', { where: where.sql }), where.params);

  return Number(row!.count);
}

export async function actionsSince(ctx: Ctx, since: string): Promise<string[]> {
  const rows = await ctx.exec.query(READ(ctx.n, 'actions_since'), [since]);

  return rows.map((row) => row.action!);
}

export async function loggingStartedAt(ctx: Ctx): Promise<string | null> {
  const [row] = await ctx.exec.query(READ(ctx.n, 'logging_started_at'), []);

  return row?.value ?? null;
}

export function filterOn(where: Where, filter: ResolvedFilter): void {
  where.anyOf('e.actor_id', filter.actor);
  where.anyOf('e.actor_type', filter.actorType);
  where.anyOf('e.outcome', filter.outcome);
  where.anyOf('e.affected_user_id', filter.affectedUser);
  where.anyOf('e.request_id', filter.requestId);

  where.anyOf('e.call_id', filter.call);

  where.anyOf('e.agent_id', filter.agent);
  where.anyOf('e.agent_name', filter.agentName);

  where.anyOf('e.country::text', filter.country);

  if (filter.action !== undefined) actionsOn(where, filter.action);

  if (filter.target?.length === 0) {
    where.add('false');
  } else if (filter.target !== undefined) {
    where.add(
      `(${where.equals('e.target_type', filter.target)} or ${where.equals('e.target_id', filter.target)})`,
    );
  }

  if (filter.changed !== undefined) {
    where.add(
      filter.changed.length === 0 ? 'false' : `e.changed_fields && ${where.list(filter.changed)}`,
    );
  }

  if (filter.created !== undefined) createdOn(where, filter.created);

  if (filter.sealed !== undefined) {
    where.add(filter.sealed ? 's.sequence is not null' : 's.sequence is null');
  }
}

/** Exact actions with `=`, categories (`member.*`) as `like` prefixes. `*` is every action. */
function actionsOn(where: Where, actions: readonly string[]): void {
  if (actions.includes('*')) return;

  const exact = actions.filter((action) => !action.endsWith('.*'));
  const prefixes = actions
    .filter((action) => action.endsWith('.*'))
    .map((action) => `${action.slice(0, -1).replaceAll(/[\\%_]/g, '\\$&')}%`);
  const parts: string[] = [];

  if (exact.length > 0) parts.push(where.equals('e.action', exact));
  if (prefixes.length > 0) parts.push(where.equals('e.action', prefixes, 'like'));

  where.add(parts.length === 0 ? 'false' : `(${parts.join(' or ')})`);
}

function createdOn(where: Where, ranges: readonly TimeRange[]): void {
  if (ranges.length === 0) {
    where.add('false');

    return;
  }

  const each = ranges.map((range) => {
    const bounds: string[] = [];

    if (range.gte !== undefined) bounds.push(`${TIME} >= ${where.param(range.gte)}::timestamptz`);
    if (range.lt !== undefined) bounds.push(`${TIME} < ${where.param(range.lt)}::timestamptz`);

    return bounds.length === 0 ? 'true' : bounds.join(' and ');
  });

  where.add(each.length === 1 ? each[0]! : `(${each.map((part) => `(${part})`).join(' or ')})`);
}

export async function subjectsByEmail(
  ctx: Ctx,
  tenantId: string,
  emailHmacs: readonly string[],
): Promise<string[]> {
  if (emailHmacs.length === 0) return [];

  const rows = await ctx.exec.query(READ(ctx.n, 'subjects_by_email'), [
    tenantId,
    JSON.stringify(emailHmacs),
  ]);

  return rows.map((row) => row.subject_id!);
}
