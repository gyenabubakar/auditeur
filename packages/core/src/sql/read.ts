import { AuditAdapterError } from '~/errors.ts';
import type { ScanOptions, StoredEntry } from '~/adapter.ts';
import { READ } from './dialect.ts';
import { toStoredEntry } from './rows.ts';
import type { Ctx } from './dialect.ts';

export async function getById(ctx: Ctx, tenantId: string, id: string): Promise<StoredEntry | null> {
  const [row] = await ctx.run(READ('by_id'), [tenantId, id]);

  return row === undefined ? null : toStoredEntry(row);
}

export async function scan(
  ctx: Ctx,
  tenantId: string,
  options: ScanOptions,
): Promise<StoredEntry[]> {
  const limit = String(options.limit);

  if (options.afterId === undefined) {
    return (await ctx.run(READ('scan'), [tenantId, limit])).map(toStoredEntry);
  }

  const [cursor] = await ctx.run(READ('exists'), [tenantId, options.afterId]);

  if (cursor === undefined) {
    throw new AuditAdapterError(`No entry ${options.afterId} in ${tenantId}`);
  }

  const rows = await ctx.run(READ('scan_after'), [tenantId, limit, options.afterId]);

  return rows.map(toStoredEntry);
}

/** Tenants with unsealed entries, the longest waiting first. */
export async function pendingTenants(ctx: Ctx, limit: number): Promise<string[]> {
  const rows = await ctx.run(READ('pending_tenants'), [String(limit)]);

  return rows.map((row) => row.tenant_id!);
}
