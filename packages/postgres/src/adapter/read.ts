import { AuditAdapterError } from 'auditeur';
import type { ScanOptions, StoredEntry } from 'auditeur';
import { entryColumns, toStoredEntry } from './sql.ts';
import type { Ctx } from './sql.ts';

export async function getById(ctx: Ctx, tenantId: string, id: string): Promise<StoredEntry | null> {
  const [row] = await ctx.exec.query(
    `${entryColumns(ctx.n)}
where e.tenant_id = $1 and e.id = $2`,
    [tenantId, id],
  );

  return row === undefined ? null : toStoredEntry(row);
}

export async function scan(
  ctx: Ctx,
  tenantId: string,
  options: ScanOptions,
): Promise<StoredEntry[]> {
  const params: unknown[] = [tenantId, String(options.limit)];
  let after = '';

  if (options.afterId !== undefined) {
    const [cursor] = await ctx.exec.query(
      `select 1 as found from ${ctx.n.events} where tenant_id = $1 and id = $2`,
      [tenantId, options.afterId],
    );

    if (cursor === undefined) {
      throw new AuditAdapterError(`No entry ${options.afterId} in ${tenantId}`);
    }

    params.push(options.afterId);
    after = `and (e.recorded_at, e.id) > (
  select recorded_at, id from ${ctx.n.events} where tenant_id = $1 and id = $3
)`;
  }

  const rows = await ctx.exec.query(
    `${entryColumns(ctx.n)}
where e.tenant_id = $1 ${after}
order by e.recorded_at, e.id
limit $2::int`,
    params,
  );

  return rows.map(toStoredEntry);
}

/** Tenants with unsealed entries, the longest waiting first. */
export async function pendingTenants(ctx: Ctx, limit: number): Promise<string[]> {
  const rows = await ctx.exec.query(
    `select tenant_id from ${ctx.n.pending}
group by tenant_id
order by min(recorded_at), tenant_id
limit $1::int`,
    [String(limit)],
  );

  return rows.map((row) => row.tenant_id!);
}
