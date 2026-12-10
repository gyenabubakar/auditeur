import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Base class of every error auditeur throws on purpose. */
export class AuditError extends Error {
  override name = 'AuditError';
}

/** The input to `log()`, `deny()` or `stage()` does not match the event's definition. */
export class AuditValidationError extends AuditError {
  override name = 'AuditValidationError';

  readonly issues: readonly StandardSchemaV1.Issue[];

  constructor(message: string, issues: readonly StandardSchemaV1.Issue[] = []) {
    super(issues.length === 0 ? message : `${message}: ${formatIssues(issues)}`);
    this.issues = issues;
  }
}

/** Why a filter typed as text does not parse: the values, so a UI can say it in any language. */
export type FilterProblem =
  /** A word with no `key:`, such as `ada`: there is no free-text search. */
  | { code: 'notAFilter'; token: string }
  | { code: 'unknownKey'; key: string }
  | { code: 'noValue'; key: string }
  | { code: 'controlCharacters'; key: string }
  /** A value its key does not take, such as `country:ghana`. */
  | {
      code: 'badValue';
      key: 'sealed' | 'actor_type' | 'outcome' | 'country' | 'action' | 'created';
      value: string;
    }
  /** A `created:` range that ends before it starts, as ISO times. */
  | { code: 'emptyRange'; from: string; to: string }
  | { code: 'unclosedQuote' };

/** A filter typed as text does not parse. `message` is in English; `problem` is for a UI. */
export class AuditFilterError extends AuditValidationError {
  override name = 'AuditFilterError';
  readonly problem: FilterProblem;

  constructor(message: string, problem: FilterProblem) {
    super(message);
    this.problem = problem;
  }
}

/** No tenant is known for a write, or a tenant id is not valid. */
export class AuditTenantError extends AuditError {
  override name = 'AuditTenantError';
}

/** The database adapter failed or cannot provide what was asked of it. */
export class AuditAdapterError extends AuditError {
  override name = 'AuditAdapterError';
}

/** `authorize` refused a read, or the read is for another tenant without `crossTenant`. */
export class AuditPermissionError extends AuditError {
  override name = 'AuditPermissionError';
}

/**
 * A legal hold stops an erase, redact or purge. `holdId` names it: `null` when the holds
 * changed while a purge ran, and running it again re-checks them.
 */
export class AuditHoldError extends AuditError {
  override name = 'AuditHoldError';
  readonly holdId: string | null;

  constructor(message: string, holdId: string | null) {
    super(message);
    this.holdId = holdId;
  }
}

/** auditeur or an event is set up wrongly, such as an event registered in two instances. */
export class AuditConfigError extends AuditError {
  override name = 'AuditConfigError';
}

function formatIssues(issues: readonly StandardSchemaV1.Issue[]): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? [])
        .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.');

      return path === '' ? issue.message : `${path}: ${issue.message}`;
    })
    .join('; ');
}
