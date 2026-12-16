import { createAuthClient } from 'better-auth/client';
import { describe, expect, it } from 'vitest';
import { AuditPermissionError } from '~/errors.ts';
import type { AuditEntryView, QueryPage } from '~/query/index.ts';
import { HEADERS, ORIGIN, setup, TENANT } from './_test/setup.ts';
import { auditeurClient } from './client.ts';
import { readsOwnActivity } from './index.ts';

const AUDITOR = { type: 'system', name: 'auditor' } as const;

describe('GET /auditeur/activity', () => {
  it('gives a person their own entries, through authorize, and logs the read', async () => {
    const t = setup({
      // A person may read their own activity, with personal data masked. The auditor reads all.
      authorize: (request) => {
        if (request.reader?.actor?.type === 'system') return { allow: true };

        return readsOwnActivity(request) ? { allow: true, pii: 'mask' } : { allow: false };
      },
    });
    const ada = await t.signUp('Ada');
    const bob = await t.signUp('Bob');

    await t.auth.api
      .signInEmail({ body: { email: ada.user.email, password: 'wrong-password' } })
      .catch(() => undefined);
    await t.auth.api.changePassword({
      body: { currentPassword: 'correct-horse-1', newPassword: 'correct-horse-2' },
      headers: ada.headers,
    });

    // Through the HTTP handler, as the browser calls it.
    const response = await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/auditeur/activity?limit=10`, { headers: ada.headers }),
    );
    const page = (await response.json()) as QueryPage;

    expect(response.status).toBe(200);
    expect(page.entries.map((entry) => entry.action)).toEqual([
      'auth.password_changed',
      'auth.login_failed',
      'auth.login_succeeded',
      'auth.user_created',
    ]);
    expect(page.entries.every((entry) => entry.affectedUser?.id === ada.user.id)).toBe(true);
    expect(page.entries[0]!.affectedUser!.email).toEqual({ $redacted: 'pii' });

    // Bob sees only his own.
    const bobs = await t.call<QueryPage>('listAuditeurActivity', { headers: bob.headers });

    expect(bobs.entries.map((entry: AuditEntryView) => entry.affectedUser?.id)).toEqual([
      bob.user.id,
      bob.user.id,
    ]);

    // Any wider read, by the same person, is refused by the same rule.
    await expect(
      t.instance.bind({ tenantId: TENANT, actor: { type: 'user', id: ada.user.id } }).query(),
    ).rejects.toThrow(AuditPermissionError);

    // The read is in the log, as any read is.
    const reads = await t.instance
      .bind({ tenantId: TENANT, actor: AUDITOR })
      .query({ filter: 'action:audit_log.viewed' });

    expect(reads.entries.map((entry) => entry.actor)).toContainEqual(
      expect.objectContaining({ type: 'user', user: expect.objectContaining({ id: ada.user.id }) }),
    );
  });

  it('answers 401 with no session, and 403 when authorize refuses', async () => {
    const t = setup({ authorize: () => ({ allow: false }) });
    const ada = await t.signUp('Ada');

    const anonymous = await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/auditeur/activity`, { headers: HEADERS }),
    );
    const refused = await t.auth.handler(
      new Request(`${ORIGIN}/api/auth/auditeur/activity`, { headers: ada.headers }),
    );

    expect(anonymous.status).toBe(401);
    expect(refused.status).toBe(403);
  });

  it('is authClient.auditeur.activity() in the browser, with auditeurClient()', async () => {
    const t = setup();
    const ada = await t.signUp('Ada');
    const client = createAuthClient({
      baseURL: ORIGIN,
      plugins: [auditeurClient()],
      fetchOptions: {
        customFetchImpl: (url, init) => t.auth.handler(new Request(url, init)),
        headers: Object.fromEntries(ada.headers),
      },
    });

    const { data, error } = await client.auditeur.activity({ query: { limit: 1 } });

    expect(error).toBeNull();
    expect(data!.entries.map((entry) => entry.action)).toEqual(['auth.login_succeeded']);
    expect(data!.nextCursor).toEqual(expect.any(String));
  });
});
