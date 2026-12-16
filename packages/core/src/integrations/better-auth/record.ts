import * as api from 'better-auth/api';
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import type { GenericEndpointContext, HookEndpointContext } from 'better-auth';
import { writerOf } from '~/named-methods.ts';
import type { AuditWriter } from '~/auditeur-types.ts';
import type { ActorInput, AuditContext, OriginInput, TargetRef, UserRef } from '~/events/inputs.ts';
import type { EventHandle } from '~/events/types.ts';
import type { QueryOptions, QueryPage } from '~/query/read.ts';

/** better-auth's request, in an endpoint hook or a database hook. */
export type Ctx = GenericEndpointContext;

export interface TenantRequest {
  /** The person the entry is about, or `null`, as for a failed sign-in with an unknown email. */
  user: UserRef | null;
  /** The organization of an organization plugin event, else `null`. */
  organizationId: string | null;
  /** better-auth's request, to read a header or the path. `null` outside a request. */
  ctx: Ctx | null;
}

export interface AuditeurPluginOptions<Tx> {
  /**
   * Your Auditeur instance. Its `events` must include `betterAuthEvents(plugins)`, and its
   * adapter's transaction is the one `transaction` opens.
   */
  audit: AuditWriter<Tx> & {
    bind(context: AuditContext): { query(options?: QueryOptions): Promise<QueryPage> };
  };
  /**
   * The tenant of each entry: one id for a single-tenant app, or a function of the request.
   * With the organization plugin, return `organizationId` when it is set.
   */
  tenantId: string | ((request: TenantRequest) => string | Promise<string>);
  /**
   * Opens a transaction, for the events that are not `standalone`. better-auth has saved its
   * change by then, in its own transaction, so the entry gets one of its own:
   * `transaction: (write) => db.transaction(write)`.
   */
  transaction: (write: (tx: Tx) => Promise<unknown>) => Promise<unknown>;
}

interface Entry {
  /** Defaults to the signed-in user, or the impersonation actor while an admin acts as them. */
  actor?: ActorInput;
  affectedUser?: UserRef | null;
  target?: TargetRef;
  metadata?: Record<string, unknown>;
  changes?: { before: object | null; after: object | null };
  organizationId?: string | null;
}

export type Write = (ctx: Ctx | null, event: EventHandle, entry: Entry) => Promise<void>;

export interface Hook {
  matcher: (ctx: HookEndpointContext) => boolean;
  handler: ReturnType<typeof createAuthMiddleware>;
}

/** A hook for these paths, or for every path. */
export function on(paths: readonly string[] | 'every', run: (ctx: Ctx) => Promise<void>): Hook {
  return {
    matcher: (ctx) => paths === 'every' || paths.includes(ctx.path ?? ''),
    handler: createAuthMiddleware(async (ctx) => {
      await run(ctx as unknown as Ctx);
    }),
  };
}

/** better-auth itself, as for a ban that ends on its own. */
export const BETTER_AUTH_ACTOR: ActorInput = { type: 'system', name: 'better-auth' };

export function writer<Tx>(options: AuditeurPluginOptions<Tx>): Write {
  return async (ctx, event, entry) => {
    const actor = entry.actor ?? (await sessionActor(ctx)) ?? BETTER_AUTH_ACTOR;
    const organizationId = entry.organizationId ?? null;
    const user = entry.affectedUser ?? personOf(actor);
    const tenantId = await tenantOf(options.tenantId, { user, organizationId, ctx });
    const input = defined({
      tenantId,
      actor,
      origin: originOf(ctx),
      affectedUser: entry.affectedUser ?? undefined,
      target: entry.target,
      metadata: entry.metadata,
      changes: entry.changes,
    });

    const audit = writerOf(options.audit);

    if (event.options.standalone) {
      await audit.log(event as never, input as never);
    } else {
      await options.transaction((tx) => audit.log(event as never, { ...input, tx } as never));
    }
  };
}

export async function tenantOf(
  tenantId: AuditeurPluginOptions<unknown>['tenantId'],
  request: TenantRequest,
): Promise<string> {
  if (typeof tenantId === 'string') return tenantId;

  return tenantId(request);
}

export function userRef(user: UserLike): UserRef {
  return {
    id: user.id,
    email: typeof user.email === 'string' ? user.email : null,
    name: typeof user.name === 'string' ? user.name : null,
  };
}

interface UserLike {
  id: string;
  email?: unknown;
  name?: unknown;
}

interface SessionLike {
  session: object;
  user: UserLike;
}

/**
 * The signed-in session. Some endpoints, such as the organization plugin's, check it without
 * keeping it on the context: then it is read from the request's cookie.
 */
export async function sessionOf(ctx: Ctx): Promise<SessionLike | null> {
  return (ctx.context.session ?? (await getSessionFromCtx(ctx))) as SessionLike | null;
}

/** The signed-in user, or the admin acting as them as an impersonation actor. */
export async function sessionActor(
  ctx: Ctx | null,
  given?: SessionLike | null,
): Promise<ActorInput | null> {
  const session = given !== undefined || ctx === null ? (given ?? null) : await sessionOf(ctx);

  if (ctx === null || session === null) return null;

  const subject = userRef(session.user);
  const operatorId = (session.session as { impersonatedBy?: unknown }).impersonatedBy;

  if (typeof operatorId !== 'string' || operatorId === '') return { type: 'user', user: subject };

  const operator = await ctx.context.internalAdapter.findUserById(operatorId);

  return {
    type: 'impersonation',
    operator: operator === null ? { id: operatorId } : userRef(operator),
    subject,
  };
}

export async function userById(ctx: Ctx, id: string): Promise<UserRef | null> {
  const user = await ctx.context.internalAdapter.findUserById(id);

  return user === null ? null : userRef(user);
}

/** The account an email names, if better-auth knows it. */
export async function userByEmail(ctx: Ctx, email: string): Promise<UserRef | null> {
  if (!email.includes('@')) return null;

  const found = await ctx.context.internalAdapter.findUserByEmail(email.toLowerCase());

  return found === null ? null : userRef(found.user);
}

/**
 * Values kept for the length of one better-auth request, such as a row read in a `before`
 * hook so the `after` hook can log what it was.
 */
const requests = new WeakMap<object, Map<string, unknown>>();

export function requestState(ctx: Ctx): Map<string, unknown> {
  let state = requests.get(ctx.context);

  if (state === undefined) {
    state = new Map();
    requests.set(ctx.context, state);
  }

  return state;
}

/** What the endpoint answered, or `null` when it failed or answered nothing. */
export function returnedOf<T = Record<string, unknown>>(ctx: Ctx): T | null {
  const returned = returnedValue(ctx);

  if (!isObject(returned)) return null;

  if (typeof returned.statusCode === 'number' && returned.statusCode >= 300) return null;

  return returned as T;
}

/** What the endpoint answered, or the `APIError` it threw. Set for `after` hooks only. */
export function returnedValue(ctx: Ctx): unknown {
  return (ctx.context as { returned?: unknown }).returned;
}

export type Row = Record<string, unknown> & { id: string };

/** A row of a plugin's table, by one field, read through better-auth's adapter. */
export async function findRow(
  ctx: Ctx,
  model: string,
  match: Record<string, string>,
): Promise<Row | null> {
  const where = Object.entries(match).map((pair) => ({ field: pair[0], value: pair[1] }));

  return (await ctx.context.adapter.findOne<Row>({ model, where })) ?? null;
}

export function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export function bodyOf(ctx: Ctx): Record<string, unknown> {
  return isObject(ctx.body) ? ctx.body : {};
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function personOf(actor: ActorInput): UserRef | null {
  if (actor.type === 'user') return 'user' in actor ? actor.user : { id: actor.id };

  if (actor.type === 'impersonation') return actor.subject;

  return null;
}

export function originOf(ctx: Ctx | null): OriginInput | undefined {
  if (ctx === null) return undefined;

  const headers = ctx.headers ?? ctx.request?.headers;

  if (headers === undefined) return undefined;

  const ip = getIP(headers, ctx.context.options);

  return { ip: ip === '' ? null : ip, userAgent: headers.get('user-agent') || null };
}

type GetIP = (headers: Headers, options: unknown) => string | null;

/** better-auth 1.7 renamed `getIp` to `getIP`. A named import of either fails on the other. */
const getIP: GetIP =
  (api as unknown as { getIP?: GetIP }).getIP ?? (api as unknown as { getIp: GetIP }).getIp;

function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined)) as T;
}
