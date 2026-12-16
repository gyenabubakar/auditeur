import type { DBAdapter } from 'better-auth';
import {
  ApiKeyCreated,
  ApiKeyExpired,
  ApiKeyRevoked,
  ApiKeyScopesUpdated,
  ApiKeyUpdated,
} from '~/catalog/api-keys.ts';
import { diff } from '~/diff.ts';
import type { ActorInput, UserRef } from '~/events/inputs.ts';
import {
  BETTER_AUTH_ACTOR,
  bodyOf,
  findRow,
  isObject,
  on,
  requestState,
  returnedOf,
  sessionOf,
  stringOf,
  userById,
  userRef,
} from './record.ts';
import type { Ctx, Hook, Row, Write } from './record.ts';

const UPDATE = '/api-key/update';
const DELETE = '/api-key/delete';

/** What `api_key.updated` compares. `metadata` is left out: it is the app's own data. */
const FIELDS = [
  'name',
  'enabled',
  'expiresAt',
  'remaining',
  'refillAmount',
  'refillInterval',
  'rateLimitEnabled',
  'rateLimitTimeWindow',
  'rateLimitMax',
] as const;

const MODEL = 'apikey';
const PAGE = 100;

/**
 * The `apiKey` plugin (`@better-auth/api-key`). A key belongs to a user, or to an organization
 * (`references: 'organization'`), whose entries then go to the organization's tenant.
 */
export function apiKeyHooks(write: Write): {
  before: Hook[];
  after: Hook[];
  watch: (adapter: DBAdapter) => DBAdapter;
} {
  // Keys a person is deleting right now: `api_key.revoked` covers them, even when expired.
  const deleting = new Set<string>();

  return {
    watch: (adapter) => watchExpiredKeys(adapter, write, deleting),
    before: [
      on([UPDATE, DELETE], async (ctx) => {
        const id = stringOf(bodyOf(ctx).keyId);
        const row = id === null ? null : await findRow(ctx, 'apikey', { id });

        if (row === null) return;

        requestState(ctx).set('apiKey', row);

        if (ctx.path === DELETE) deleting.add(row.id);
      }),
    ],
    after: [
      on(['/api-key/create'], async (ctx) => {
        const key = returnedOf<Row>(ctx);

        if (key === null) return;

        await write(ctx, ApiKeyCreated, {
          ...(await ownerOf(ctx, key)),
          target: targetOf(key),
          changes: {
            before: null,
            after: {
              name: stringOf(key.name),
              scopes: scopesOf(key.permissions),
              expiresAt: dateOf(key.expiresAt),
            },
          },
          metadata: typeof key.key === 'string' ? { token: key.key } : {},
        });
      }),
      on([UPDATE], async (ctx) => {
        const key = returnedOf<Row>(ctx);
        const old = requestState(ctx).get('apiKey') as Row | undefined;

        if (key === null || old === undefined) return;

        const entry = { ...(await ownerOf(ctx, key)), target: targetOf(key) };
        const scopes = diff(
          { scopes: scopesOf(old.permissions) },
          { scopes: scopesOf(key.permissions) },
        );
        const fields = diff(comparable(old), comparable(key));

        if (scopes.fields.length > 0) {
          await write(ctx, ApiKeyScopesUpdated, { ...entry, changes: scopes });
        }

        if (fields.fields.length > 0) {
          await write(ctx, ApiKeyUpdated, { ...entry, changes: fields });
        }
      }),
      on([DELETE], async (ctx) => {
        const key = requestState(ctx).get('apiKey') as Row | undefined;

        if (key !== undefined) deleting.delete(key.id);

        if (returnedOf(ctx)?.success !== true || key === undefined) return;

        await write(ctx, ApiKeyRevoked, {
          ...(await ownerOf(ctx, key)),
          target: targetOf(key),
          metadata: {},
        });
      }),
    ],
  };
}

/**
 * better-auth removes expired keys straight through its database adapter, with no hook to
 * listen to: when a key past its end date is checked, and now and then when a key endpoint is
 * called. So the adapter is watched, and each expired key it removes is logged, with
 * better-auth as the actor. Keys kept only in secondary storage never reach the adapter.
 */
function watchExpiredKeys(adapter: DBAdapter, write: Write, deleting: Set<string>): DBAdapter {
  /**
   * Removes one key it read, by id. Two sweeps can read the same key at once: only the one
   * whose delete removed it logs it.
   */
  async function remove(key: Row): Promise<number> {
    const removed = await adapter.deleteMany({
      model: MODEL,
      where: [{ field: 'id', value: key.id }],
    });
    const end = key.expiresAt == null ? NaN : new Date(key.expiresAt as string).getTime();

    // `!(<=)` also skips a key with no end date (NaN).
    if (removed === 0 || !(end <= Date.now()) || deleting.has(key.id)) return removed;

    const referenceId = String(key.referenceId ?? key.userId);
    const user = await adapter.findOne<Row>({
      model: 'user',
      where: [{ field: 'id', value: referenceId }],
    });

    await write(null, ApiKeyExpired, {
      actor: BETTER_AUTH_ACTOR,
      ...(user === null ? { organizationId: referenceId } : { affectedUser: userRef(user) }),
      target: targetOf(key),
    });

    return removed;
  }

  const watched: Partial<DBAdapter> = {
    async delete(input) {
      if (input.model !== MODEL) return adapter.delete(input);

      const key = await adapter.findOne<Row>({ model: MODEL, where: input.where });

      if (key !== null) await remove(key);
    },
    async deleteMany(input) {
      if (input.model !== MODEL) return adapter.deleteMany(input);

      let count = 0;

      for (;;) {
        const keys = await adapter.findMany<Row>({ model: MODEL, where: input.where, limit: PAGE });
        let removed = 0;

        for (const key of keys) removed += await remove(key);

        count += removed;

        if (keys.length < PAGE || removed === 0) break;
      }

      return count;
    },
  };

  return new Proxy(adapter, {
    get(target, property, receiver) {
      if (Object.hasOwn(watched, property)) return watched[property as keyof DBAdapter];

      return Reflect.get(target, property, receiver);
    },
  });
}

/**
 * The person who owns the key, or its organization. A user's key always has their id as its
 * `referenceId`, so any other id is an organization's.
 */
async function ownerOf(ctx: Ctx, key: Row): Promise<Owner> {
  const referenceId = String(key.referenceId ?? key.userId);
  const signedIn = (await sessionOf(ctx))?.user.id;

  if (signedIn !== undefined && signedIn !== referenceId) return { organizationId: referenceId };

  const user = await userById(ctx, referenceId);

  if (user === null) return { organizationId: referenceId };

  if (signedIn !== undefined) return { affectedUser: user };

  // The app's server can act for a user with no session: the user is then the actor.
  return { affectedUser: user, actor: { type: 'user', user } };
}

interface Owner {
  actor?: ActorInput;
  affectedUser?: UserRef;
  organizationId?: string;
}

function targetOf(key: Row): { id: string; name: string | null } {
  return { id: key.id, name: stringOf(key.name) };
}

/** better-auth keeps permissions as `{ resource: [actions] }`, as JSON text in the table. */
function scopesOf(permissions: unknown): string[] {
  const parsed = typeof permissions === 'string' ? parseJson(permissions) : permissions;

  if (!isObject(parsed)) return [];

  return Object.entries(parsed)
    .flatMap((entry) => {
      const actions = Array.isArray(entry[1]) ? (entry[1] as unknown[]) : [];

      return actions.map((action) => `${entry[0]}:${String(action)}`);
    })
    .sort();
}

function comparable(key: Row): Record<string, unknown> {
  return Object.fromEntries(
    FIELDS.filter((field) => field in key).map((field) => [
      field,
      field === 'expiresAt' ? dateOf(key[field]) : (key[field] ?? null),
    ]),
  );
}

function dateOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  return new Date(value as string).toISOString();
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
