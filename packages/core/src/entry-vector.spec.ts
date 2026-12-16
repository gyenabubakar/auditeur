import { describe, expect, it } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- the shared vectors live in the repo's spec/
import vector from '../../../spec/vectors/entry-v1.json' with { type: 'json' };
import { canonicalize } from './canonicalize.ts';
import { fingerprint } from './crypto.ts';
import { getAt } from './data.ts';
import { decodeEntry } from './decode.ts';
import { fromBase64Url, utf8 } from './encoding.ts';
import { sha256Hex } from './seal-hash.ts';
import type { DataKey, KeyStore, StoredEntry } from './adapter.ts';
import type { Json } from './canonicalize.ts';

const BODY_MEMBERS = [
  'action',
  'actor',
  'affectedUser',
  'batchId',
  'callId',
  'causedBy',
  'changes',
  'denialReason',
  'eventVersion',
  'format',
  'id',
  'idempotencyKey',
  'metadata',
  'occurredAt',
  'origin',
  'outcome',
  'requestId',
  'source',
  'target',
  'tenantId',
  'tier',
];

async function importKey(kid: string): Promise<DataKey | null> {
  const key = vector.keys.find((item) => item.kid === kid);

  if (key === undefined) return null;

  const algorithm = key.kind === 'hmac' ? { name: 'HMAC', hash: 'SHA-256' } : 'AES-GCM';
  const usages: KeyUsage[] = key.kind === 'hmac' ? ['sign'] : ['decrypt'];

  return {
    kid,
    key: await crypto.subtle.importKey('raw', fromBase64Url(key.raw), algorithm, false, usages),
  };
}

const keyStore = {
  getKey: (_tenantId: string, kid: string) => importKey(kid),
} as KeyStore<unknown>;

describe('complete entry vector (spec/vectors/entry-v1.json)', () => {
  const body = JSON.parse(vector.body) as Record<string, Json>;

  it('is canonical, with every member of spec section 3.2', async () => {
    expect(canonicalize(body)).toBe(vector.body);
    expect(Object.keys(body)).toEqual(BODY_MEMBERS);
    expect(await sha256Hex(vector.body)).toBe(vector.bodyHash);
  });

  it('decrypts to the logical entry', async () => {
    const stored: StoredEntry = {
      tenantId: body.tenantId as string,
      id: body.id as string,
      format: 1,
      body: utf8(vector.body),
      bodyHash: vector.bodyHash,
      index: {} as StoredEntry['index'],
      recordedAt: '2026-01-31T09:15:00.000Z',
      seal: null,
    };

    const entry = await decodeEntry(stored, keyStore);

    expect(entry).toEqual({
      ...vector.decoded,
      occurredAt: stored.recordedAt,
      recordedAt: stored.recordedAt,
      seal: null,
    });
  });

  it('fingerprints secrets with the tenant key', async () => {
    const hmac = (await importKey('hk_tenant'))!;

    for (const secret of vector.secrets) {
      const keys = secret.path.split('/').slice(1);

      expect(getAt(body, keys)).toEqual({
        $secret: { v: 1, mask: 'fingerprint', value: await fingerprint(hmac, secret.value) },
      });
    }
  });
});
