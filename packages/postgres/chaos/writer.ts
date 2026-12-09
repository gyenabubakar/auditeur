// A chaos writer: writes entries in business transactions until it is killed. Some
// transactions roll back, and some repeat an idempotency key.
import { app, env, ItemChanged, pick, TENANTS } from './shared.ts';

const sealing = process.argv[2] === 'inline' ? 'inline' : 'deferred';
const { pool, audit } = app(env(), sealing);
const people = ['usr_1', 'usr_2', 'usr_3', 'usr_4'];

/** Now and then an idempotency key from a small set, so some entries repeat one. */
function repeatedKey(): { idempotencyKey?: string } {
  if (Math.random() >= 0.05) return {};

  return { idempotencyKey: `key_${Math.floor(Math.random() * 20)}` };
}

async function once(): Promise<void> {
  const client = await pool.connect();
  const rollBack = Math.random() < 0.1;
  const person = pick(people);

  // A cut connection is also reported as an `error` event, which would end the process.
  function ignore(): void {}

  client.on('error', ignore);

  try {
    await client.query('begin');
    await audit.context.run(
      {
        tenantId: pick(TENANTS),
        actor: { type: 'user', user: { id: person, email: `${person}@example.com`, name: null } },
        origin: { ip: '203.0.113.7' },
      },
      () =>
        audit.log(ItemChanged, {
          tx: client,
          target: { id: `item_${Math.floor(Math.random() * 100)}` },
          affectedUser: { id: pick(people), email: null, name: null },
          ...repeatedKey(),
        }),
    );
    await client.query(rollBack ? 'rollback' : 'commit');
  } catch {
    // Killed connections and the like: the transaction is gone, which is the point.
    await client.query('rollback').catch(() => undefined);
  } finally {
    client.off('error', ignore);
    client.release();
  }
}

for (;;) await once();
