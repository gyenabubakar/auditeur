import { AuditAdapterError } from 'auditeur';
import type { ScanOptions, StoredEntry } from 'auditeur';
import { READ } from '~/sql/query-files.ts';
import { toStoredEntry } from './sql.ts';
import type { Ctx } from './sql.ts';

export async function getById(ctx: Ctx, tenantId: string, id: string): Promise<StoredEntry | null> {
  const [row] = await ctx.exec.query(READ(ctx.n, 'by_id'), [tenantId, id]);

  return row === undefined ? null : toStoredEntry(row);
}

export async function scan(
  ctx: Ctx,
  tenantId: string,
  options: ScanOptions,
): Promise<StoredEntry[]> {
  const limit = String(options.limit);

  if (options.afterId === undefined) {
    return (await ctx.exec.query(READ(ctx.n, 'scan'), [tenantId, limit])).map(toStoredEntry);
  }

  const [cursor] = await ctx.exec.query(READ(ctx.n, 'exists'), [tenantId, options.afterId]);

  if (cursor === undefined) {
    throw new AuditAdapterError(`No entry ${options.afterId} in ${tenantId}`);
  }

  const rows = await ctx.exec.query(READ(ctx.n, 'scan_after'), [tenantId, limit, options.afterId]);

  return rows.map(toStoredEntry);
}

/** Tenants with unsealed entries, the longest waiting first. */
export async function pendingTenants(ctx: Ctx, limit: number): Promise<string[]> {
  const rows = await ctx.exec.query(READ(ctx.n, 'pending_tenants'), [String(limit)]);

  return rows.map((row) => row.tenant_id!);
}
