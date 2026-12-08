import type { ActorInput, OriginInput, UserRef } from '~/events/inputs.ts';

/*
 * The shapes below are the parts of better-auth's hook context these helpers read, written
 * out here so this module needs nothing from better-auth, at run time or in its types.
 */

export interface BetterAuthUser {
  id: string;
  email?: string | null | undefined;
  name?: string | null | undefined;
}

export interface BetterAuthSessionRecord {
  ipAddress?: string | null | undefined;
}

/** What `ctx.context.session`, `ctx.context.newSession` and `getSessionFromCtx()` hold. */
export interface BetterAuthSession {
  session: BetterAuthSessionRecord;
  user: BetterAuthUser;
}

/** The `ctx` that better-auth passes to `hooks.before` and `hooks.after`. */
export interface BetterAuthHookContext {
  path?: string | undefined;
  body?: unknown;
  headers?: Headers | undefined;
  request?: Request | undefined;
  context: {
    session?: BetterAuthSession | null | undefined;
    newSession?: BetterAuthSession | null | undefined;
    returned?: unknown;
  };
}

export interface FromBetterAuthOptions {
  /**
   * A session to use when the hook context has none, such as the one `getSessionFromCtx()`
   * returns in a `before` hook for `/sign-out`.
   */
  session?: BetterAuthSession | null | undefined;
  /**
   * The client's IP for this request, such as `getIP(ctx.headers, ctx.context.options)` from
   * `better-auth/api`. When left out, only a session created by this request gives an IP.
   */
  ip?: string | null | undefined;
}

export interface BetterAuthAuditContext {
  actor: { type: 'user'; user: UserRef };
  origin: OriginInput;
}

/** The metadata of `AuthLoginSucceeded` in `auditeur/events/auth`. */
export interface LoginSucceededMetadata {
  method: string;
  mfa?: boolean;
}

export interface LoginSucceededInput extends BetterAuthAuditContext {
  metadata: LoginSucceededMetadata;
}

export interface LoginSucceededOptions extends Pick<FromBetterAuthOptions, 'ip'> {
  /** Overrides the method read from the path, such as `passkey` for a plugin's own path. */
  method?: string | undefined;
}

/** The metadata of `AuthLoginFailed` in `auditeur/events/auth`. */
export interface LoginFailedMetadata {
  /** The email or username that was tried, or `unknown`. It may not belong to any user. */
  identifier: string;
  /** `invalid_credentials`, or better-auth's error code in lower case. */
  reason: string;
}

export interface LoginFailedInput {
  actor: ActorInput;
  origin: OriginInput;
  metadata: LoginFailedMetadata;
}

/** The input of `AuthPasswordChanged` in `auditeur/events/auth`, but for `tx`. */
export interface PasswordChangedInput extends BetterAuthAuditContext {
  affectedUser: UserRef;
  metadata: { reset: boolean };
}

/** What `loginFailedInput()` writes when the body has no email or username. */
export const UNKNOWN_IDENTIFIER = 'unknown';

/**
 * The signed-in user as the actor, and the request's origin. The user comes from the session
 * this request created (sign-in, sign-up), else the current one, else `options.session`.
 * Returns `null` when there is no session.
 */
export function fromBetterAuthSession(
  ctx: BetterAuthHookContext,
  options: FromBetterAuthOptions = {},
): BetterAuthAuditContext | null {
  const created = ctx.context.newSession ?? null;
  const current = created ?? ctx.context.session ?? options.session ?? null;

  if (current === null) return null;

  const { user } = current;
  // An older session's IP is the one it signed in from, not this request's.
  const ip = options.ip !== undefined ? options.ip : (created?.session.ipAddress ?? null);

  return {
    actor: {
      type: 'user',
      user: { id: user.id, email: user.email ?? null, name: user.name ?? null },
    },
    origin: { ip: ip === '' ? null : ip, userAgent: userAgentOf(ctx) },
  };
}

/**
 * The input for a successful sign-in, for an `after` hook: this request created a session,
 * and the user had none before. Returns `null` otherwise, such as when better-auth only
 * replaces a session (enabling two-factor does this).
 */
export function loginSucceededInput(
  ctx: BetterAuthHookContext,
  options: LoginSucceededOptions = {},
): LoginSucceededInput | null {
  if (!ctx.context.newSession || ctx.context.session) return null;

  const context = fromBetterAuthSession(ctx, { ip: options.ip });
  const path = ctx.path ?? '';

  if (context === null) return null;

  const metadata: LoginSucceededMetadata = { method: options.method ?? loginMethodOf(path) };

  if (path.startsWith('/two-factor/')) metadata.mfa = true;

  return { ...context, metadata };
}

/**
 * The input for a failed sign-in, for an `after` hook. Returns `null` unless the request was
 * a sign-in (`/sign-in/...`) that better-auth answered with an error. Only the email or
 * username is read from the body, never the password. Add `affectedUser` when you know whose
 * account it is: the identifier is then encrypted under that person's key.
 */
export function loginFailedInput(
  ctx: BetterAuthHookContext,
  options: Pick<FromBetterAuthOptions, 'ip'> = {},
): LoginFailedInput | null {
  const path = ctx.path ?? '';
  const error = ctx.context.returned;

  if (!path.startsWith('/sign-in/') || !isApiError(error)) return null;

  const body = isObject(ctx.body) ? ctx.body : {};
  const identifier = [body.email, body.username].find(
    (value): value is string => typeof value === 'string' && value !== '',
  );

  return {
    actor: { type: 'anonymous' },
    origin: { ip: options.ip ?? null, userAgent: userAgentOf(ctx) },
    metadata: { identifier: identifier ?? UNKNOWN_IDENTIFIER, reason: reasonOf(error) },
  };
}

/**
 * The input for a password change, for an `after` hook on `/change-password`: the user changed
 * their own password. Returns `null` for any other request, or when the change failed.
 */
export function passwordChangedInput(
  ctx: BetterAuthHookContext,
  options: Pick<FromBetterAuthOptions, 'ip'> = {},
): PasswordChangedInput | null {
  if (ctx.path !== '/change-password' || isApiError(ctx.context.returned)) return null;

  const context = fromBetterAuthSession(ctx, options);

  if (context === null) return null;

  return { ...context, affectedUser: context.actor.user, metadata: { reset: false } };
}

const LOGIN_METHODS: Record<string, string> = {
  '/sign-up/email': 'password',
  '/sign-in/email': 'password',
  '/sign-in/username': 'password',
  '/sign-in/phone-number': 'password',
  '/sign-in/social': 'oauth',
  '/callback/:id': 'oauth',
  '/one-tap/callback': 'oauth',
  '/magic-link/verify': 'magic_link',
  '/sign-in/email-otp': 'email_otp',
  '/sign-in/anonymous': 'anonymous',
};

/** The second step of a two-factor sign-in follows a password sign-in. */
function loginMethodOf(path: string): string {
  if (path.startsWith('/two-factor/')) return 'password';

  return LOGIN_METHODS[path] ?? path.replace(/^\//, '');
}

interface ApiErrorLike {
  statusCode: number;
  status?: unknown;
  body?: unknown;
}

/** better-auth's `APIError`, found by its shape so this module does not import it. */
function isApiError(value: unknown): value is ApiErrorLike {
  return isObject(value) && typeof value.statusCode === 'number' && value.statusCode >= 400;
}

const CREDENTIAL_ERRORS = new Set(['INVALID_EMAIL_OR_PASSWORD', 'INVALID_USERNAME_OR_PASSWORD']);

function reasonOf(error: ApiErrorLike): string {
  const code = codeOf(error);

  return CREDENTIAL_ERRORS.has(code) ? 'invalid_credentials' : code.toLowerCase();
}

function codeOf(error: ApiErrorLike): string {
  if (isObject(error.body) && typeof error.body.code === 'string') return error.body.code;

  return typeof error.status === 'string' ? error.status : String(error.statusCode);
}

function userAgentOf(ctx: BetterAuthHookContext): string | null {
  return (ctx.headers ?? ctx.request?.headers)?.get('user-agent') || null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
