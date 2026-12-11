import { AuthPasskeyAdded, AuthPasskeyRemoved, AuthPasskeyRenamed } from '~/catalog/auth.ts';
import { diff } from '~/diff.ts';
import {
  bodyOf,
  findRow,
  on,
  requestState,
  returnedOf,
  sessionActor,
  stringOf,
  userById,
} from './record.ts';
import type { Ctx, Hook, Row, Write } from './record.ts';

const UPDATE = '/passkey/update-passkey';
const DELETE = '/passkey/delete-passkey';

/** The `passkey` plugin (`@better-auth/passkey`). A sign-in with a passkey is a core sign-in. */
export function passkeyHooks(write: Write): { before: Hook[]; after: Hook[] } {
  async function log(
    ctx: Ctx,
    event: typeof AuthPasskeyAdded | typeof AuthPasskeyRemoved,
    passkey: Row,
  ): Promise<void> {
    const owner = await userById(ctx, String(passkey.userId));

    if (owner === null) return;

    const name = stringOf(passkey.name);

    // A passkey can be registered before sign-up, with no session: its owner added it.
    await write(ctx, event, {
      actor: (await sessionActor(ctx)) ?? { type: 'user', user: owner },
      affectedUser: owner,
      metadata: { passkeyId: passkey.id, ...(name === null ? {} : { name }) },
    });
  }

  return {
    before: [
      on([UPDATE, DELETE], async (ctx) => {
        const id = stringOf(bodyOf(ctx).id);
        const row = id === null ? null : await findRow(ctx, 'passkey', { id });

        if (row !== null) requestState(ctx).set('passkey', row);
      }),
    ],
    after: [
      on(['/passkey/verify-registration'], async (ctx) => {
        const passkey = returnedOf<Row>(ctx);

        if (passkey !== null) await log(ctx, AuthPasskeyAdded, passkey);
      }),
      on([UPDATE], async (ctx) => {
        const old = requestState(ctx).get('passkey') as Row | undefined;
        const passkey = returnedOf<{ passkey: Row }>(ctx)?.passkey;

        if (old === undefined || passkey === undefined) return;

        const changes = diff({ name: stringOf(old.name) }, { name: stringOf(passkey.name) });
        const owner = await userById(ctx, String(passkey.userId));

        if (changes.fields.length === 0 || owner === null) return;

        await write(ctx, AuthPasskeyRenamed, {
          affectedUser: owner,
          changes,
          metadata: { passkeyId: passkey.id },
        });
      }),
      on([DELETE], async (ctx) => {
        const passkey = requestState(ctx).get('passkey') as Row | undefined;

        if (returnedOf(ctx) !== null && passkey !== undefined) {
          await log(ctx, AuthPasskeyRemoved, passkey);
        }
      }),
    ],
  };
}
