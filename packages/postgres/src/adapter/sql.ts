import type { StoredEntry } from 'auditeur';
import type { Row, SqlExecutor } from '~/executor.ts';
import type { Names } from '~/sql/names.ts';

/** What every query needs: where to run it, and the table names. */
export interface Ctx {
  exec: SqlExecutor;
  n: Names;
}

/** A timestamp as RFC 3339 UTC with milliseconds, the form the seal hash uses. */
export function ms(column: string): string {
  return `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/** The columns of a stored entry, as text. Joins the seal, if there is one. */
export function entryColumns(n: Names): string {
  return `select e.tenant_id, e.id, e.format::text as format,
  encode(e.body, 'base64') as body, encode(e.body_hash, 'hex') as body_hash,
  json_build_object(
    'action', e.action, 'actorType', e.actor_type, 'actorId', e.actor_id,
    'affectedUserId', e.affected_user_id, 'targetType', e.target_type, 'targetId', e.target_id,
    'outcome', e.outcome, 'changedFields', to_json(e.changed_fields), 'requestId', e.request_id,
    'country', e.country, 'occurredAt', ${ms('e.occurred_at')}, 'idempotencyKey', e.idempotency_key
  )::text as index,
  ${ms('e.recorded_at')} as recorded_at,
  s.sequence::text as sequence, encode(s.prev_hash, 'hex') as prev_hash,
  encode(s.hash, 'hex') as hash, ${ms('s.sealed_at')} as sealed_at
from ${n.events} e
left join ${n.seals} s on s.tenant_id = e.tenant_id and s.event_id = e.id`;
}

export function toStoredEntry(row: Row): StoredEntry {
  return {
    tenantId: row.tenant_id!,
    id: row.id!,
    format: Number(row.format),
    body: fromBase64(row.body!),
    bodyHash: row.body_hash!,
    index: JSON.parse(row.index!) as StoredEntry['index'],
    recordedAt: row.recorded_at!,
    seal:
      row.sequence === null || row.sequence === undefined
        ? null
        : {
            sequence: Number(row.sequence),
            prevHash: row.prev_hash ?? null,
            hash: row.hash!,
            sealedAt: row.sealed_at!,
          },
  };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';

  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }

  return btoa(binary);
}

/** Postgres breaks base64 into lines; `atob` skips the line breaks. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  return bytes;
}
