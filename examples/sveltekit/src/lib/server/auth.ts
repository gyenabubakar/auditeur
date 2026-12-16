// Sign-in with better-auth. The `auditeur()` plugin writes sign-ups, sign-ins, failed sign-ins,
// sign-outs, password changes and ended sessions to the audit log.
import { auditeur } from 'auditeur/integrations/better-auth';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { audit } from '#lib/server/audit/audit.ts';
import { db } from '#lib/server/db/db.ts';
import { accounts, sessions, users, verifications } from '#lib/server/db/schema.ts';
import { findMemberByEmail, TENANT } from '#lib/server/members.ts';
import { BETTER_AUTH_SECRET, BETTER_AUTH_URL } from '$app/env/private';
import { getRequestEvent } from '$app/server';

export const auth = betterAuth({
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: { user: users, session: sessions, account: accounts, verification: verifications },
  }),
  emailAndPassword: { enabled: true },
  databaseHooks: {
    user: {
      create: {
        // Only the example's members may sign up. The user takes the member's id, so a person
        // is one subject in the log, whether they signed in or changed a role.
        // Demo only: with no email verification, whoever signs up first owns that member.
        async before(user) {
          const member = await findMemberByEmail(user.email);

          if (member === null) {
            throw new APIError('FORBIDDEN', { message: 'Only members can sign up' });
          }

          return { data: { ...user, id: member.id, name: member.name } };
        },
      },
    },
  },
  plugins: [
    // After every plugin that changes the session. Only a cookie plugin may come after it.
    auditeur({ audit, tenantId: TENANT, transaction: (write) => db.transaction(write) }),
    // Sets the cookies of calls made from form actions; better-auth wants it last.
    sveltekitCookies(getRequestEvent),
  ],
});
