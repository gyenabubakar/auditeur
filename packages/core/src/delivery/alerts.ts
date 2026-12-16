import { AuditConfigError } from '~/errors.ts';
import { normalizeFilter } from '~/query/index.ts';
import type { FilterAst, FilterInput } from '~/query/index.ts';
import type { AuditEntryView } from '~/query/view.ts';
import type { Destination } from './types.ts';

/**
 * A rule that sends matching entries to someone as they are sealed. Rules live in code, not
 * the database: they can hold functions, and what is alerted on should go through review.
 */
export interface AlertRule {
  /** Unique among the instance's rules. Its place in each tenant's chain is kept by it. */
  id: string;
  /** Which entries it looks at. */
  filter: FilterInput | FilterAst | string;
  /** A finer check in code, on the entry as a reader with personal data masked sees it. */
  when?: (entry: AuditEntryView) => boolean;
  /**
   * At most one send per tenant in this time, such as `5m` or `1h`: matches in between are
   * dropped, not queued. Defaults to no limit.
   */
  throttle?: string;
  destination: Destination;
}

export interface DefaultAlertsOptions {
  destination: Destination;
  /** Defaults to `5m`. */
  throttle?: string;
}

const THROTTLE = /^([1-9]\d{0,4})(s|m|h|d)$/;
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** A throttle such as `5m` in milliseconds; 0 for none. */
export function throttleMs(rule: AlertRule): number {
  if (rule.throttle === undefined) return 0;

  const match = THROTTLE.exec(rule.throttle);

  if (match === null) {
    throw new AuditConfigError(
      `Alert ${rule.id}: throttle "${rule.throttle}" is not a duration such as 30s, 5m or 1h`,
    );
  }

  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}

export function checkAlerts(rules: readonly AlertRule[]): void {
  const ids = new Set<string>();

  for (const rule of rules) {
    if (typeof rule.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(rule.id)) {
      throw new AuditConfigError(
        `Alert id "${String(rule.id)}": use lowercase letters, digits, - and _`,
      );
    }

    if (ids.has(rule.id)) throw new AuditConfigError(`Two alerts have the id ${rule.id}`);

    ids.add(rule.id);
    throttleMs(rule);

    try {
      normalizeFilter(rule.filter);
    } catch (error) {
      throw new AuditConfigError(
        `Alert ${rule.id}: the filter is not valid: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** A role field can hold several roles, such as `member,admin`. */
function grantsAdmin(entry: AuditEntryView): boolean {
  const roles = entry.changes?.after?.role;

  if (typeof roles !== 'string') return false;

  return roles
    .split(',')
    .map((role) => role.trim().toLowerCase())
    .some((role) => role === 'admin' || role === 'owner');
}

function widensScopes(entry: AuditEntryView): boolean {
  const before = entry.changes?.before?.scopes;
  const after = entry.changes?.after?.scopes;

  if (!Array.isArray(after)) return false;

  const had = new Set(Array.isArray(before) ? before.map(String) : []);

  return after.some((scope) => !had.has(String(scope)));
}

/**
 * Rules most teams want, after auditlog.dev's list: someone made admin or owner, MFA turned
 * off, an API key given more scopes, impersonation used, the log exported, and a stream that
 * keeps failing. The action names follow the common pattern (`member.role_updated`,
 * `auth.mfa_disabled`, `api_key.scopes_updated`); events named otherwise need rules of their
 * own.
 */
export function defaultAlerts(options: DefaultAlertsOptions): AlertRule[] {
  const { destination } = options;
  const throttle = options.throttle ?? '5m';

  return [
    {
      id: 'admin-granted',
      filter:
        'action:member.role_updated action:member.role_changed action:user.role_updated changed:role outcome:allowed',
      when: grantsAdmin,
      throttle,
      destination,
    },
    {
      id: 'mfa-disabled',
      filter: 'action:auth.mfa_disabled action:user.mfa_disabled outcome:allowed',
      throttle,
      destination,
    },
    {
      id: 'api-key-scope-widened',
      filter: 'action:api_key.scopes_updated changed:scopes outcome:allowed',
      when: widensScopes,
      throttle,
      destination,
    },
    { id: 'impersonation-used', filter: 'actor_type:impersonation', throttle, destination },
    { id: 'audit-log-exported', filter: 'action:audit_log.exported', throttle, destination },
    { id: 'stream-failing', filter: 'action:audit_log.stream_failing', throttle, destination },
  ];
}
