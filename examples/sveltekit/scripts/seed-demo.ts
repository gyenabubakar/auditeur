// Writes made-up history to the log, so the audit log page has something to show: sign-ins,
// failed sign-ins, role changes and refused ones, about 150 entries. Run it after the
// migrations. Every entry is dated now: an event without a transaction is dated when it is
// written, so its time cannot be made up.
// It builds its own instance, as `audit.ts` reads SvelteKit's env modules, which only load
// inside SvelteKit.
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { AuthLoginFailed, AuthLoginSucceeded, AuthLogout } from 'auditeur/events/auth';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres';
import { EVENTS, MemberRoleChangeDenied, MemberRoleUpdated } from '#lib/server/audit/events.ts';
import { members } from '#lib/server/db/schema.ts';

type Role = (typeof members.$inferSelect)['role'];

const db = drizzle(process.env.DATABASE_URL!);

const audit = auditeur({
  database: drizzleAdapter(db),
  events: EVENTS,
  keys: { kek: process.env.AUDITEUR_KEK! },
  retention: { tiers: { standard: '2y' }, default: 'standard' },
});

const ADA = { id: 'usr_ada', email: 'ada@example.com', name: 'Ada Lovelace' };
const GRACE = { id: 'usr_grace', email: 'grace@example.com', name: 'Grace Hopper' };
const ALAN = { id: 'usr_alan', email: 'alan@example.com', name: 'Alan Turing' };
const PEOPLE = [ADA, GRACE, ALAN];

function as(person: typeof ADA) {
  return audit.bind({
    tenantId: 'tenant_acme',
    actor: { type: 'user', user: person },
    origin: { ip: '203.0.113.9', country: 'GB' },
  });
}

/** Grace becomes admin, then editor again: the change and its entry in one transaction. */
async function changeGrace(before: Role, after: Role): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(members).set({ role: after }).where(eq(members.id, GRACE.id));
    await as(ADA).log(MemberRoleUpdated, {
      tx,
      target: { id: GRACE.id, name: GRACE.name },
      affectedUser: GRACE,
      changes: { before: { role: before }, after: { role: after } },
    });
  });
}

try {
  for (let day = 0; day < 60; day += 1) {
    const person = PEOPLE[day % PEOPLE.length]!;

    if (day % 9 === 4) {
      await audit
        .bind({
          tenantId: 'tenant_acme',
          actor: { type: 'anonymous' },
          origin: { ip: '203.0.113.9', country: 'GB' },
        })
        .log(AuthLoginFailed, {
          metadata: { identifier: person.email, reason: 'invalid_credentials' },
          affectedUser: person,
        });
    }

    await as(person).log(AuthLoginSucceeded, { metadata: { method: 'password' } });

    if (day === 20) await changeGrace('editor', 'admin');
    if (day === 27) await changeGrace('admin', 'editor');
    if (day === 12 || day === 41) {
      await as(ALAN).deny(MemberRoleChangeDenied, {
        target: { id: ALAN.id, name: ALAN.name },
        reason: 'Only admins can change roles',
      });
    }

    await as(person).log(AuthLogout, {});
  }

  console.log('Wrote the demo history. Run the sealer to seal it.');
} finally {
  await db.$client.end();
}
