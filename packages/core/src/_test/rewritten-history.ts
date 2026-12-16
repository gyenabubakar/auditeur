import { createInstance } from '~/auditeur.ts';
import { diff } from '~/diff.ts';
import { generateSigningKey } from '~/integrity/signing.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { Anchor } from '~/integrity/anchor.ts';
import type { Jwks } from '~/integrity/signing.ts';
import { MemberRoleUpdated } from './events.ts';

const TENANT = 'tenant_acme';

/**
 * Two bundles of four entries, with checkpoints at 2 and 4, signed with the same key: the
 * honest history, whose checkpoints went to `anchors`, and a rewritten one, as whoever holds
 * the database and the signing key can make. Both pass a check with the public keys alone.
 */
export async function rewrittenHistory(
  anchors: Anchor[],
): Promise<{ honest: string; rewritten: string; publicKeys: Jwks }> {
  const signing = { current: { keyId: 'sig_1', privateKey: await generateSigningKey() } };

  async function history(withAnchors: Anchor[], role: 'admin' | 'editor') {
    const database = memoryAdapter();
    const audit = createInstance(
      {
        database,
        events: { MemberRoleUpdated },
        keys: { kek: TEST_KEK },
        signing,
        checkpoints: { every: 2 },
        anchors: withAnchors,
      },
      true,
    );

    for (let round = 0; round < 2; round++) {
      await audit.context.run(
        { tenantId: TENANT, actor: { type: 'system', name: 'test' } },
        async () => {
          for (let index = 0; index < 2; index++) {
            await database.transaction((tx) =>
              audit.log.MemberRoleUpdated({
                tx,
                target: { id: 'mem_1', name: 'Ada' },
                affectedUser: { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' },
                changes: diff({ role: 'viewer' as const }, { role }),
              }),
            );
          }
        },
      );

      const run = await audit.seal();

      if (run.anchorErrors.length > 0) throw run.anchorErrors[0]!;
    }

    let text = '';

    for await (const line of audit.exportBundle({ tenantId: TENANT })) text += line;

    return { text, publicKeys: await audit.publicKeys() };
  }

  const honest = await history(anchors, 'admin');
  const rewritten = await history([], 'editor');

  return { honest: honest.text, rewritten: rewritten.text, publicKeys: honest.publicKeys };
}
