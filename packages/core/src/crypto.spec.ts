import { describe, expect, it } from 'vitest';
import {
  decryptValue,
  emailIndex,
  encryptValue,
  fingerprint,
  generateKek,
  importKek,
  isEncryptedValue,
} from './crypto.ts';
import { toBase64Url } from './encoding.ts';
import { AuditConfigError } from './errors.ts';
import { memoryAdapter } from './memory/adapter.ts';
import { memoryKeyStore } from './memory/key-store.ts';
import type { DataKey, KeyStore, TenantKeyScope } from './adapter.ts';
import type { EncryptionContext } from './crypto.ts';

const CONTEXT: EncryptionContext = {
  tenantId: 'tenant_acme',
  eventId: '01JF6Z3M4K7Q8R9S0T1V2W3X4Y',
  path: '/metadata/note',
};

async function setup(): Promise<{ store: KeyStore<unknown> }> {
  return { store: memoryKeyStore(await importKek(generateKek())) };
}

async function subjectKey(store: KeyStore<unknown>, tenantId: string, subject: string) {
  const keys = await store.keysFor(null, tenantId, {
    subjects: [subject],
    tenant: [],
    entry: false,
  });

  return keys.subjects.get(subject)!;
}

async function entryKey(store: KeyStore<unknown>, tenantId: string): Promise<DataKey> {
  return (await store.keysFor(null, tenantId, { subjects: [], tenant: [], entry: true })).entry!;
}

async function tenantKey(store: KeyStore<unknown>, tenantId: string, scope: TenantKeyScope) {
  const keys = await store.keysFor(null, tenantId, { subjects: [], tenant: [scope], entry: false });

  return keys.tenant.get(scope)!;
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
    const key = await entryKey(store, CONTEXT.tenantId);
    const envelope = await encryptValue(key, value, CONTEXT);

    expect(isEncryptedValue(envelope)).toBe(true);
    expect(envelope.$enc).toMatchObject({ v: 1, alg: 'A256GCM', kid: key.kid });
    expect(await decryptValue(key, envelope, CONTEXT)).toEqual(value);
  });

  it('uses a fresh IV every time', async () => {
    const { store } = await setup();
    const key = await entryKey(store, CONTEXT.tenantId);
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
    const key = await entryKey(store, CONTEXT.tenantId);
    const envelope = await encryptValue(key, 'secret note', CONTEXT);

    await expect(decryptValue(key, envelope, { ...CONTEXT, ...change })).rejects.toThrow();
  });

  it('will not decrypt a changed ciphertext', async () => {
    const { store } = await setup();
    const key = await entryKey(store, CONTEXT.tenantId);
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
    const key = await tenantKey(store, 't', 'secret-hmac');
    const value = await fingerprint(key, 'https://hooks.slack.com/T0/B0/xyz');

    expect(value).toMatch(/^[0-9a-f]{8}$/);
    expect(await fingerprint(key, 'https://hooks.slack.com/T0/B0/xyz')).toBe(value);
    expect(await fingerprint(key, 'https://hooks.slack.com/T0/B0/abc')).not.toBe(value);
  });

  it('differs between tenants', async () => {
    const { store } = await setup();
    const a = await tenantKey(store, 'a', 'secret-hmac');
    const b = await tenantKey(store, 'b', 'secret-hmac');

    expect(await fingerprint(a, 'same')).not.toBe(await fingerprint(b, 'same'));
  });
});

describe('emailIndex', () => {
  it('matches the same email however it is written, and only in its tenant', async () => {
    const { store } = await setup();
    const key = await tenantKey(store, 't', 'index');
    const value = await emailIndex(key, 'ada@example.com');

    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(await emailIndex(key, '  Ada@Example.COM ')).toBe(value);
    expect(await emailIndex(key, 'bob@example.com')).not.toBe(value);
    expect(await emailIndex(await tenantKey(store, 'other', 'index'), 'ada@example.com')).not.toBe(
      value,
    );
  });
});

describe('memoryKeyStore', () => {
  it('returns the same key for a subject every time, even when asked at once', async () => {
    const { store } = await setup();
    const keys = await Promise.all([
      subjectKey(store, 't', 'usr_1'),
      subjectKey(store, 't', 'usr_1'),
    ]);

    expect(keys[0].kid).toBe(keys[1].kid);
    expect(keys[0].kid).toMatch(/^sk_/);
    expect((await subjectKey(store, 't', 'usr_2')).kid).not.toBe(keys[0].kid);
    expect((await subjectKey(store, 'other', 'usr_1')).kid).not.toBe(keys[0].kid);
  });

  it('creates a new key for every entry', async () => {
    const { store } = await setup();
    const first = await entryKey(store, 't');

    expect(first.kid).toMatch(/^ek_/);
    expect((await entryKey(store, 't')).kid).not.toBe(first.kid);
  });

  it('gives every key the entry asks for in one call', async () => {
    const { store } = await setup();
    const keys = await store.keysFor(null, 't', {
      subjects: ['usr_1', 'usr_2'],
      tenant: ['secret-hmac', 'index'],
      entry: true,
    });

    expect([...keys.subjects.keys()]).toEqual(['usr_1', 'usr_2']);
    expect([...keys.tenant.keys()]).toEqual(['secret-hmac', 'index']);
    expect(keys.tenant.get('index')!.kid).toMatch(/^ik_/);
    expect(keys.entry!.kid).toMatch(/^ek_/);
    expect(keys.subjects.get('usr_1')!.kid).toBe((await subjectKey(store, 't', 'usr_1')).kid);
  });

  it('gives back a stored key that decrypts what the new key encrypted', async () => {
    const { store } = await setup();
    const key = await subjectKey(store, CONTEXT.tenantId, 'usr_1');
    const envelope = await encryptValue(key, 'zoe@example.com', CONTEXT);
    const loaded = await store.getKey(CONTEXT.tenantId, key.kid);

    expect(await decryptValue(loaded!, envelope, CONTEXT)).toBe('zoe@example.com');
    expect(await store.getKey('other_tenant', key.kid)).toBeNull();
  });

  it('cannot give back a destroyed key, and makes a new one for the subject', async () => {
    const { store } = await setup();
    const key = await subjectKey(store, 't', 'usr_1');

    await store.destroy('t', [key.kid]);

    expect(await store.getKey('t', key.kid)).toBeNull();
    expect((await subjectKey(store, 't', 'usr_1')).kid).not.toBe(key.kid);
  });

  it('drops keys created in a memory transaction that rolls back', async () => {
    const database = memoryAdapter();
    const store = database.keyStore(await importKek(generateKek()));
    let created!: DataKey;

    await expect(
      database.transaction(async (tx) => {
        created = (
          await store.keysFor(tx, 't', { subjects: ['usr_1'], tenant: [], entry: false })
        ).subjects.get('usr_1')!;
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');

    expect(await store.getKey('t', created.kid)).toBeNull();
    expect((await subjectKey(store as KeyStore<unknown>, 't', 'usr_1')).kid).not.toBe(created.kid);
  });

  it('makes a second transaction wait for a key another one is creating, as Postgres does', async () => {
    const database = memoryAdapter();
    const store = database.keyStore(await importKek(generateKek()));
    const request = { subjects: ['usr_1'], tenant: [], entry: false };
    let created!: () => void;
    const first = new Promise<void>((resolve) => {
      created = resolve;
    });

    const rolledBack = database
      .transaction(async (tx) => {
        await store.keysFor(tx, 't', request);
        created();
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error('roll back');
      })
      .catch(() => undefined);
    const second = first.then(() =>
      database.transaction(async (tx) =>
        (await store.keysFor(tx, 't', request)).subjects.get('usr_1')!,
      ),
    );

    await rolledBack;

    const kept = await second;

    // The second transaction got a key of its own, which outlives the first one's rollback.
    expect(await store.getKey('t', kept.kid)).not.toBeNull();
  });
});
