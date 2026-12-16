/**
 * The better-auth plugin with better-auth and Auditeur on one Postgres database. better-auth
 * commits its change before any plugin hook can write (see the plugin's docs), so these tests
 * pin down what each request does when the audit write then fails.
 */
import { auditeur, generateKek } from 'auditeur';
import { auditeur as auditeurPlugin, betterAuthEvents } from 'auditeur/integrations/better-auth';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import { DATABASES, scratch } from './support/databases.ts';
import type { Database } from './support/databases.ts';

const ORIGIN = 'http://localhost:3000';
const TENANT = 'tenant_accounts';
const cleanUp: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of cleanUp.splice(0).reverse()) await close();
});

async function setup(database: Database) {
  const db = await scratch(database, { binding: 'pg', placement: 'search_path' });
  const pool = new pg.Pool({
    connectionString: database.url,
    max: 4,
    options: `-c search_path=${db.schema}`,
  });

  cleanUp.push(
    () => db.close(),
    () => pool.end(),
  );

  const audit = auditeur({
    database: postgresAdapter(db.driver, db.options),
    events: { ...betterAuthEvents() },
    keys: { kek: generateKek() },
  });
  // better-auth's own Kysely over pg, with real transactions.
  const auth = betterAuth({
    database: pool,
    secret: 'a-test-secret-that-is-long-enough-1234',
    baseURL: ORIGIN,
    emailAndPassword: { enabled: true },
    plugins: [auditeurPlugin({ audit, tenantId: TENANT, transaction: db.transaction })],
  });

  await (await getMigrations(auth.options)).runMigrations();
  // Stands for "the audit write fails": any insert into the log raises while `audit_down` has a row.
  await db.admin.query(`
    create table audit_down (since timestamptz);
    create function refuse_audit() returns trigger language plpgsql as $$
    begin
      if exists (select 1 from audit_down) then raise exception 'the audit log is down'; end if;
      return new;
    end $$;
    create trigger refuse_audit before insert on auditeur_events
      for each row execute function refuse_audit();
  `);

  const reader = audit.bind({ tenantId: TENANT });

  return {
    auth,
    /** Signs a person up, and returns the headers of their signed-in browser. */
    async signUp(email: string) {
      const result = await auth.api.signUpEmail({
        body: { email, password: 'correct-horse-1', name: 'Ada' },
        returnHeaders: true,
      });
      const cookie = result.headers
        .getSetCookie()
        .map((value) => value.split(';')[0]!)
        .join('; ');

      return new Headers({ cookie, origin: ORIGIN });
    },
    async down(on: boolean) {
      await db.admin.query(on ? 'insert into audit_down values (now())' : 'delete from audit_down');
    },
    async actions() {
      const page = await reader.query({ limit: 100, order: 'newest' });

      return page.entries.map((entry) => entry.action).reverse();
    },
    async count(table: string) {
      const result = await db.admin.query<{ n: number }>(
        `select count(*)::int as n from "${table}"`,
      );

      return result.rows[0]!.n;
    },
  };
}

describe.skipIf(DATABASES.length === 0)('the better-auth plugin, on Postgres', () => {
  describe.each(DATABASES)('$name', (database) => {
    it('writes the entries to the same database', async () => {
      const t = await setup(database);
      const headers = await t.signUp('ada@example.com');

      await t.auth.api.changePassword({
        body: { currentPassword: 'correct-horse-1', newPassword: 'correct-horse-2' },
        headers,
      });
      await t.auth.api.signOut({ headers });

      expect(await t.actions()).toEqual([
        'auth.user_created',
        'auth.login_succeeded',
        'auth.password_changed',
        'auth.logout',
      ]);
    });

    it('fails each request when the audit write fails, and keeps what better-auth saved', async () => {
      const t = await setup(database);
      const headers = await t.signUp('ada@example.com');

      await t.down(true);

      // Sign-up: the user is saved, the request fails, no one is signed in.
      await expect(
        t.auth.api.signUpEmail({
          body: { email: 'bob@example.com', password: 'correct-horse-1', name: 'Bob' },
        }),
      ).rejects.toThrow('the audit log is down');
      expect(await t.count('user')).toBe(2);

      // Change password: the new password is saved, the request fails.
      await expect(
        t.auth.api.changePassword({
          body: { currentPassword: 'correct-horse-1', newPassword: 'correct-horse-2' },
          headers,
        }),
      ).rejects.toThrow('the audit log is down');

      // Sign-out: the session ends, the request fails.
      await expect(t.auth.api.signOut({ headers })).rejects.toThrow('the audit log is down');
      expect(await t.auth.api.getSession({ headers })).toBeNull();

      await t.down(false);

      await expect(
        t.auth.api.signInEmail({ body: { email: 'ada@example.com', password: 'correct-horse-2' } }),
      ).resolves.toMatchObject({ user: { email: 'ada@example.com' } });
      expect(await t.actions()).toEqual([
        'auth.user_created',
        'auth.login_succeeded',
        'auth.login_succeeded',
      ]);
    });
  });
});
