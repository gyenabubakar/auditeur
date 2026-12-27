import type { StoredEntry } from '~/adapter.ts';
import type { Row } from './executor.ts';

/** A row of the `entry` columns, as an entry. */
export function toStoredEntry(row: Row): StoredEntry {
  return {
    tenantId: row.tenant_id!,
    id: row.id!,
    format: Number(row.format),
    body: fromBase64(row.body!),
    bodyHash: row.body_hash!,
    index: JSON.parse(row.index!) as StoredEntry['index'],
    recordedAt: row.recorded_at!,
    seal: sealOf(row),
  };
}

function sealOf(row: Row): StoredEntry['seal'] {
  if (row.sequence === null || row.sequence === undefined) return null;

  return {
    sequence: Number(row.sequence),
    prevHash: row.prev_hash ?? null,
    hash: row.hash!,
    sealedAt: row.sealed_at!,
  };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';

  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }

  return btoa(binary);
}

/** Databases break base64 into lines; `atob` skips the line breaks. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  return bytes;
}
