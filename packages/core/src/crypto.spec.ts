import { describe, expect, it } from 'vitest';
import {
  decryptValue,
  encryptValue,
  fingerprint,
  generateKek,
  importKek,
  isEncryptedValue,
} from './crypto.ts';
import { toBase64Url } from './encoding.ts';
import { AuditConfigError } from './errors.ts';
import { memoryKeyStore } from './memory/key-store.ts';
import type { KeyEncryptionKey } from './adapter.ts';
import type { EncryptionContext } from './crypto.ts';

const CONTEXT: EncryptionContext = {
  tenantId: 'tenant_acme',
  eventId: '01JF6Z3M4K7Q8R9S0T1V2W3X4Y',
  path: '/metadata/note',
};

async function setup(): Promise<{
  kek: KeyEncryptionKey;
  store: ReturnType<typeof memoryKeyStore>;
}> {
  const kek = await importKek(generateKek());

  return { kek, store: memoryKeyStore(kek) };
}

describe('importKek', () => {
  it('rejects a key that is not 32 bytes', async () => {
    await expect(importKek(toBase64Url(new Uint8Array(16)))).rejects.toThrow(AuditConfigError);
  });

  it('rejects text that is not base64url', async () => {
    await expect(importKek('not base64!')).rejects.toThrow(AuditConfigError);
  });
});

describe('encryptValue', () => {
  it.each<[string, Parameters<typeof encryptValue>[1]]>([
    ['a string', 'zoe@example.com'],
    ['a number', 42],
    ['null', null],
    ['an object', { note: 'Zoë ✓', tags: ['a', 'b'] }],
  ])('round-trips %s', async (_name, value) => {
    const { store } = await setup();
    const key = await store.createEntryKey(null, CONTEXT.tenantId);
    const envelope = await encryptValue(key, value, CONTEXT);

    expect(isEncryptedValue(envelope)).toBe(true);
    expect(envelope.$enc).toMatchObject({ v: 1, alg: 'A256GCM', kid: key.kid });
    expect(await decryptValue(key, envelope, CONTEXT)).toEqual(value);
  });

  it('uses a fresh IV every time', async () => {
    const { store } = await setup();
    const key = await store.createEntryKey(null, CONTEXT.tenantId);
    const first = await encryptValue(key, 'same', CONTEXT);
    const second = await encryptValue(key, 'same', CONTEXT);

    expect(first.$enc.iv).not.toBe(second.$enc.iv);
    expect(first.$enc.ct).not.toBe(second.$enc.ct);
  });

  it.each<[string, Partial<EncryptionContext>]>([
    ['another tenant', { tenantId: 'tenant_globex' }],
    ['another entry', { eventId: '01JF6Z3M4K7Q8R9S0T1V2W3X4Z' }],
    ['another field', { path: '/metadata/other' }],
  ])('will not decrypt in %s', async (_name, change) => {
    const { store } = await setup();
    const key = await store.createEntryKey(null, CONTEXT.tenantId);
    const envelope = await encryptValue(key, 'secret note', CONTEXT);

    await expect(decryptValue(key, envelope, { ...CONTEXT, ...change })).rejects.toThrow();
  });

  it('will not decrypt a changed ciphertext', async () => {
    const { store } = await setup();
    const key = await store.createEntryKey(null, CONTEXT.tenantId);
    const envelope = await encryptValue(key, 'secret note', CONTEXT);
    const ct = envelope.$enc.ct;
    const flipped = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1);

    await expect(
      decryptValue(key, { $enc: { ...envelope.$enc, ct: flipped } }, CONTEXT),
    ).rejects.toThrow();
  });
});

describe('fingerprint', () => {
  it('is 8 hex characters, the same for the same key and value', async () => {
    const { store } = await setup();
    const key = await store.getOrCreateTenantKey(null, 't', 'secret-hmac');
    const value = await fingerprint(key, 'https://hooks.slack.com/T0/B0/xyz');

    expect(value).toMatch(/^[0-9a-f]{8}$/);
    expect(await fingerprint(key, 'https://hooks.slack.com/T0/B0/xyz')).toBe(value);
    expect(await fingerprint(key, 'https://hooks.slack.com/T0/B0/abc')).not.toBe(value);
  });

  it('differs between tenants', async () => {
    const { store } = await setup();
    const a = await store.getOrCreateTenantKey(null, 'a', 'secret-hmac');
    const b = await store.getOrCreateTenantKey(null, 'b', 'secret-hmac');

    expect(await fingerprint(a, 'same')).not.toBe(await fingerprint(b, 'same'));
  });
});

describe('memoryKeyStore', () => {
  it('returns the same key for a subject every time, even when asked at once', async () => {
    const { store } = await setup();
    const keys = await Promise.all([
      store.getOrCreateSubjectKey(null, 't', 'usr_1'),
      store.getOrCreateSubjectKey(null, 't', 'usr_1'),
    ]);

    expect(keys[0].kid).toBe(keys[1].kid);
    expect(keys[0].kid).toMatch(/^sk_/);
    expect((await store.getOrCreateSubjectKey(null, 't', 'usr_2')).kid).not.toBe(keys[0].kid);
    expect((await store.getOrCreateSubjectKey(null, 'other', 'usr_1')).kid).not.toBe(keys[0].kid);
  });

  it('creates a new key for every entry', async () => {
    const { store } = await setup();
    const first = await store.createEntryKey(null, 't');

    expect(first.kid).toMatch(/^ek_/);
    expect((await store.createEntryKey(null, 't')).kid).not.toBe(first.kid);
  });

  it('gives back a stored key that decrypts what the new key encrypted', async () => {
    const { store } = await setup();
    const key = await store.getOrCreateSubjectKey(null, CONTEXT.tenantId, 'usr_1');
    const envelope = await encryptValue(key, 'zoe@example.com', CONTEXT);
    const loaded = await store.getKey(CONTEXT.tenantId, key.kid);

    expect(await decryptValue(loaded!, envelope, CONTEXT)).toBe('zoe@example.com');
    expect(await store.getKey('other_tenant', key.kid)).toBeNull();
  });

  it('cannot give back a destroyed key, and makes a new one for the subject', async () => {
    const { store } = await setup();
    const key = await store.getOrCreateSubjectKey(null, 't', 'usr_1');

    await store.destroy('t', [key.kid]);

    expect(await store.getKey('t', key.kid)).toBeNull();
    expect((await store.getOrCreateSubjectKey(null, 't', 'usr_1')).kid).not.toBe(key.kid);
  });
});
