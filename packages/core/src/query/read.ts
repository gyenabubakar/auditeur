import { emailIndex } from '~/crypto.ts';
import { decodeEntry } from '~/decode.ts';
import { fromBase64Url, toBase64Url, utf8 } from '~/encoding.ts';
import { AuditPermissionError, AuditTenantError, AuditValidationError } from '~/errors.ts';
import type { DatabaseAdapter, KeyStore, QueryCursor, StoredEntry } from '~/adapter.ts';
import type { DecodePermission } from '~/decode.ts';
import type { AuditContext, EventHandle } from '~/events/index.ts';
import { jsonDescription } from './describe.ts';
import { formatFilter, normalizeFilter } from './filter.ts';
import type { FilterAst, FilterInput } from './filter.ts';
import type { AuditEntryView, Description } from './view.ts';

/** `subject_export`: everything about one person, for their access request. */
export type ReadOperation = 'query' | 'export' | 'subject_export' | 'evidence';

export interface AuthorizeRequest {
  /** The reader's context, from `audit.context.run()` or `audit.bind()`, if any. */
  reader: AuditContext | undefined;
  tenantId: string;
  operation: ReadOperation;
}

/** What a reader may do. `pii` and `sensitive` choose what is decrypted or masked. */
export interface ReadPermission {
  allow: boolean;
  /** Defaults to `decrypt`. */
  pii?: 'decrypt' | 'mask';
  /** Defaults to `mask`. */
  sensitive?: 'decrypt' | 'mask';
  /** Read a tenant other than the reader's own. Defaults to `false`. */
  crossTenant?: boolean;
}

export type Authorize = (request: AuthorizeRequest) => ReadPermission | Promise<ReadPermission>;

export interface QueryOptions {
  /** Defaults to the context's tenant. */
  tenantId?: string;
  /** A filter string, a FilterAst, or a plain object. Defaults to every entry. */
  filter?: FilterInput | FilterAst | string;
  /** `newest` (the default) or `sequence`: sealed entries in chain order, for audit walks. */
  order?: 'newest' | 'sequence';
  /** 1 to 1000. Defaults to 50. */
  limit?: number;
  /** From the previous page's `nextCursor`. */
  cursor?: string | null;
  /** For `description`. Defaults to `en`. */
  locale?: string;
}

export interface QueryPage<V = AuditEntryView> {
  entries: V[];
  /** Pass it as `cursor` for the next page; `null` on the last page. */
  nextCursor: string | null;
}

/** What reading needs from the instance. */
export interface ReadDeps {
  db: DatabaseAdapter<unknown>;
  keyStore(): Promise<KeyStore<unknown>>;
  /** The instance's events, by action, for upcasting and descriptions. */
  events: ReadonlyMap<string, EventHandle>;
  authorize: Authorize | undefined;
  defaultTenant: string | undefined;
}

/** A query that passed its permission check, ready to run page by page. */
export interface PreparedRead {
  tenantId: string;
  filter: FilterAst;
  permission: DecodePermission;
  reader: AuditContext | undefined;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

/** Resolves the tenant and the filter, and asks `authorize` before anything is read. */
export async function prepareRead(
  deps: ReadDeps,
  options: QueryOptions & { reader: AuditContext | undefined },
  operation: ReadOperation,
): Promise<PreparedRead> {
  const { reader } = options;
  const tenantId = options.tenantId ?? reader?.tenantId ?? deps.defaultTenant;

  if (tenantId === undefined) {
    throw new AuditTenantError('Reads need a tenant: pass tenantId, or read inside a context');
  }

  const permission = (await deps.authorize?.({ reader, tenantId, operation })) ?? { allow: true };

  if (!permission.allow) {
    throw new AuditPermissionError(`Not allowed to ${operation} the audit log of ${tenantId}`);
  }

  if (reader?.tenantId !== undefined && reader.tenantId !== tenantId && !permission.crossTenant) {
    throw new AuditPermissionError(
      `Reading ${tenantId} from a context of ${reader.tenantId} needs crossTenant: true`,
    );
  }

  return {
    tenantId,
    filter: normalizeFilter(options.filter ?? {}),
    reader,
    permission: { pii: permission.pii ?? 'decrypt', sensitive: permission.sensitive ?? 'mask' },
  };
}

/** One page of a prepared read, as views. */
export async function readPage(
  deps: ReadDeps,
  read: PreparedRead,
  options: QueryOptions,
): Promise<QueryPage> {
  const order = options.order ?? 'newest';
  const limit = options.limit ?? DEFAULT_LIMIT;

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new AuditValidationError(`limit must be a whole number from 1 to ${MAX_LIMIT}`);
  }

  const keyStore = await deps.keyStore();
  const stored = await deps.db.query(read.tenantId, {
    filter: await resolveEmails(deps.db, keyStore, read),
    order,
    limit: limit + 1,
    after: decodeCursor(options.cursor ?? null, order),
  });
  const shown = stored.slice(0, limit);
  const last = shown.at(-1);

  return {
    entries: await Promise.all(
      shown.map((entry) => viewOf(deps, entry, { keyStore, read, locale: options.locale })),
    ),
    nextCursor: stored.length > limit && last !== undefined ? encodeCursor(last, order) : null,
  };
}

/**
 * `actor:` and `affected_user:` take emails as well as ids. An email is turned into the
 * subjects it belongs to through the directory, so no email is stored or compared in clear.
 */
export async function resolveEmails(
  db: DatabaseAdapter<unknown>,
  keyStore: KeyStore<unknown>,
  read: Pick<PreparedRead, 'tenantId' | 'filter'>,
): Promise<FilterAst> {
  const resolved: FilterAst = { ...read.filter };

  for (const key of EMAIL_KEYS) {
    const values = read.filter[key];
    const emails = values?.filter((value) => value.includes('@')) ?? [];

    if (values === undefined || emails.length === 0) continue;

    const subjects = await db.subjectsByEmail(
      read.tenantId,
      await emailHmacs(keyStore, read.tenantId, emails),
    );

    resolved[key] = [...values.filter((value) => !value.includes('@')), ...subjects];
  }

  return resolved;
}

/**
 * The filter as it is written into `audit_log.*` entries. Emails become `email:<keyed hash>`:
 * a stored email could never be erased, and the hash is the one the directory already holds.
 */
export async function loggedFilter(deps: ReadDeps, read: PreparedRead): Promise<string> {
  const logged: FilterAst = { ...read.filter };

  for (const key of EMAIL_KEYS) {
    const values = read.filter[key];

    if (values === undefined || !values.some((value) => value.includes('@'))) continue;

    const hmacs = await emailHmacs(await deps.keyStore(), read.tenantId, values);

    logged[key] = values.map((value, index) =>
      value.includes('@') ? `email:${hmacs[index]!.slice(0, 16)}` : value,
    );
  }

  return formatFilter(logged);
}

const EMAIL_KEYS = ['actor', 'affectedUser'] as const;

async function emailHmacs(
  keyStore: KeyStore<unknown>,
  tenantId: string,
  emails: string[],
): Promise<string[]> {
  const keys = await keyStore.keysFor(null, tenantId, {
    subjects: [],
    tenant: ['index'],
    entry: false,
  });
  const indexKey = keys.tenant.get('index')!;

  return Promise.all(emails.map((email) => emailIndex(indexKey, email)));
}

interface ViewOptions {
  keyStore: KeyStore<unknown>;
  read: PreparedRead;
  locale: string | undefined;
}

/** Decrypts as far as allowed, upcasts to the event's current version, and describes. */
export async function viewOf(
  deps: ReadDeps,
  stored: StoredEntry,
  options: ViewOptions,
): Promise<AuditEntryView> {
  const entry = (await decodeEntry(stored, options.keyStore, {
    permission: options.read.permission,
  })) as unknown as Omit<AuditEntryView, 'description' | 'label'>;
  const event = deps.events.get(entry.action);
  const view = { ...entry, ...upcast(entry, event) } as AuditEntryView;
  const locale = options.locale ?? 'en';

  view.description = describe(view, event, locale);
  view.label = labelOf(entry.action, event, locale);

  return view;
}

/**
 * The value for `locale` (`pt-BR`), else for its language (`pt`), else for another locale of
 * that language (`pt` finds `pt-BR`), else for English. Case does not matter: `pt-br` is `pt-BR`.
 */
function inLocale<T>(values: Readonly<Record<string, T>>, locale: string): T | undefined {
  const keys = Object.keys(values);
  const wanted = locale.toLowerCase();
  const language = wanted.split('-')[0]!;
  const key =
    keys.find((k) => k.toLowerCase() === wanted) ??
    keys.find((k) => k.toLowerCase() === language) ??
    keys.find((k) => k.toLowerCase().startsWith(`${language}-`)) ??
    keys.find((k) => k === 'en');

  return key === undefined ? undefined : values[key];
}

/** The event's short name in `locale` (or its language), else English, else the action as words. */
function labelOf(action: string, event: EventHandle | undefined, locale: string): string {
  const label = event === undefined ? undefined : inLocale(event.options.label, locale);

  if (label !== undefined) return label;

  const words = action.replaceAll(/[._]/g, ' ');

  return words.charAt(0).toUpperCase() + words.slice(1);
}

function upcast(
  entry: Omit<AuditEntryView, 'description' | 'label'>,
  event: EventHandle | undefined,
): Pick<AuditEntryView, 'changes' | 'metadata' | 'eventVersion'> {
  let payload = { changes: entry.changes, metadata: entry.metadata };
  let version = entry.eventVersion;

  if (event !== undefined) {
    for (; version < event.options.version; version++) {
      const step = event.options.upcast[version];

      if (step === undefined) break;

      // An upcast sees what the reader sees, `Redacted` values included. One that cannot cope
      // leaves the entry at the version it reached: a read never fails for an old entry.
      try {
        payload = step(structuredClone(payload) as never) as typeof payload;
      } catch {
        break;
      }
    }
  }

  return { ...payload, eventVersion: version };
}

/**
 * The event's description in `locale` (or its language), else English, else
 * `{actor} — {action} — {target}`.
 * A describe function that throws falls back too: a read never fails for a sentence.
 */
function describe(
  view: AuditEntryView,
  event: EventHandle | undefined,
  locale: string,
): Description {
  const render = event === undefined ? undefined : inLocale(event.options.describe, locale);

  if (render !== undefined) {
    try {
      return jsonDescription(render(view));
    } catch {
      // The plain sentence below.
    }
  }

  const parts: Description = [{ kind: 'actor', actor: view.actor }];

  parts.push({ kind: 'text', text: ` — ${view.action}` });

  if (view.target !== null) {
    parts.push({ kind: 'text', text: ' — ' }, { kind: 'target', target: view.target });
  }

  return parts;
}

function encodeCursor(entry: StoredEntry, order: 'newest' | 'sequence'): string {
  return toBase64Url(utf8(JSON.stringify(positionOf(entry, order))));
}

function positionOf(entry: StoredEntry, order: 'newest' | 'sequence'): object {
  if (order === 'sequence') return { s: entry.seal!.sequence };

  return { t: entry.index.occurredAt ?? entry.recordedAt, i: entry.id };
}

function decodeCursor(cursor: string | null, order: 'newest' | 'sequence'): QueryCursor | null {
  if (cursor === null) return null;

  try {
    const position = JSON.parse(new TextDecoder().decode(fromBase64Url(cursor))) as Record<
      string,
      unknown
    >;

    if (order === 'sequence' && Number.isSafeInteger(position.s)) {
      return { sequence: position.s as number };
    }

    if (order === 'newest' && typeof position.t === 'string' && typeof position.i === 'string') {
      return { time: position.t, id: position.i };
    }
  } catch {
    // Reported below.
  }

  throw new AuditValidationError('cursor is not from a query with the same order');
}
