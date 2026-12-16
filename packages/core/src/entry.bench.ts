import { bench, describe } from 'vitest';
import { MemberRoleUpdated } from './_test/events.ts';
import { newStore } from './context.ts';
import { generateKek, importKek } from './crypto.ts';
import { diff } from './diff.ts';
import { memoryKeyStore } from './memory/key-store.ts';
import { build, prepare } from './pipeline/index.ts';

const keyStore = memoryKeyStore(await importKek(generateKek()));
const store = newStore({
  tenantId: 'tenant_acme',
  actor: { type: 'user', user: { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' } },
  requestId: 'req_1',
  origin: { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 Firefox/140.0', country: 'GH' },
});
const input = {
  target: { id: 'mem_1', name: 'Ada' },
  affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
  changes: diff({ role: 'viewer' }, { role: 'admin' }),
  metadata: { ticket: 'SUP-123' },
};

// Subject keys exist after the first write for a person, so warm them up first.
await build({
  prepared: await prepare({
    event: MemberRoleUpdated,
    input,
    mode: 'stage',
    store,
    defaultTenant: undefined,
  }),
  keyStore,
  tx: null,
  resolvers: {},
  defaultTier: null,
  causedBy: null,
  batchId: null,
});

describe('building one entry', () => {
  // Target: under 0.3 ms on Node 22 (validate, resolve, encrypt, canonicalize, hash).
  bench('member.role_updated with snapshots, origin and changes', async () => {
    const prepared = await prepare({
      event: MemberRoleUpdated,
      input,
      mode: 'stage',
      store,
      defaultTenant: undefined,
    });

    await build({
      prepared,
      keyStore,
      tx: null,
      resolvers: {},
      defaultTier: null,
      causedBy: null,
      batchId: null,
    });
  });
});
