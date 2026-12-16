import { unmarkedFields } from '~/pipeline/unmarked.ts';
import { counted } from '~/plural.ts';
import type { DatabaseAdapter } from '~/adapter.ts';
import type { Health } from '~/auditeur-types.ts';
import type { EventHandle } from '~/events/types.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { actionsOf, checkPacks } from './check.ts';
import type { PackCheck } from './check.ts';

export interface CoverageOptions {
  /** How far back to look for entries of each event. Defaults to 90. */
  days?: number;
  /**
   * Also read this tenant's newest entries, and report fields that look like personal data or
   * secrets but have no privacy marker. The read goes through `authorize` as a query by the
   * current context's actor, and is logged, as any read is.
   */
  tenantId?: string;
  /**
   * Actions that may go months with no entry, such as `incident.resolved`: having none is a
   * warning, not an error.
   */
  rare?: readonly string[];
}

export type CoverageCheck =
  | 'pack'
  | 'not_written'
  | 'unmarked'
  | 'retention'
  | 'sealing'
  | 'anchors'
  | 'streams'
  | 'tables'
  | 'setup';

export interface CoverageFinding {
  /** An `error` fails `auditeur coverage --ci`; a `warning` does not. */
  level: 'error' | 'warning';
  check: CoverageCheck;
  message: string;
}

export interface Coverage {
  /** `false` when any finding is an error. */
  ok: boolean;
  findings: CoverageFinding[];
  checkedAt: string;
  days: number;
}

export interface CoverageDeps {
  packs: PackCheck;
  /** Actions Auditeur writes itself: no call site in the app can be missing for them. */
  builtIn: ReadonlySet<string>;
  db: DatabaseAdapter<unknown>;
  health(): Promise<Health>;
  /** The tenant's newest entries, read through `query()`: `authorize` applies, and it is logged. */
  sample(tenantId: string): Promise<AuditEntryView[]>;
}

const DAY_MS = 86_400_000;
const PENDING_WARN_MS = 60_000;
const ANCHOR_WARN_MS = 60 * 60_000;

/** How complete and how safe the setup is: see `CoverageCheck` for what is looked at. */
export async function coverage(
  deps: CoverageDeps,
  options: CoverageOptions = {},
): Promise<Coverage> {
  const days = options.days ?? 90;
  const findings: CoverageFinding[] = deps.packs.packs.length === 0 ? [] : packFindings(deps.packs);
  const health = await deps.health();
  const checkedAt = new Date().toISOString();
  const written = new Set(
    await deps.db.actionsSince(new Date(Date.parse(checkedAt) - days * DAY_MS).toISOString()),
  );

  findings.push(
    ...notWritten(deps.packs, {
      written,
      skip: deps.builtIn,
      rare: new Set(options.rare ?? []),
      days,
    }),
  );
  findings.push(...healthFindings(health));

  if (options.tenantId !== undefined) {
    findings.push(...unmarked(deps.packs.events, await deps.sample(options.tenantId)));
  }

  return { ok: findings.every((finding) => finding.level !== 'error'), findings, checkedAt, days };
}

function packFindings(check: PackCheck): CoverageFinding[] {
  return checkPacks(check).map((problem) => ({
    level: problem.level,
    check: problem.retention === true ? 'retention' : 'pack',
    message: `${problem.pack}${problem.control === undefined ? '' : ` ${problem.control}`}: ${problem.message}`,
  }));
}

interface Written {
  written: ReadonlySet<string>;
  skip: ReadonlySet<string>;
  rare: ReadonlySet<string>;
  days: number;
}

/**
 * An event a pack requires that was not written in the time looked at is an error: a call
 * site is likely missing, and the pack's evidence would be empty. Optional events, other
 * events and rare ones are warnings.
 */
function notWritten(check: PackCheck, seen: Written): CoverageFinding[] {
  const { written, days } = seen;
  const expected = new Map<string, { control: string; required: boolean }>();

  for (const pack of check.packs) {
    for (const control of pack.controls) {
      for (const action of actionsOf(control)) {
        const required = control.events.includes(action);
        const known = expected.get(action);

        if (known === undefined || (required && !known.required)) {
          expected.set(action, { control: `${pack.id} ${control.id}`, required });
        }
      }
    }
  }

  const findings: CoverageFinding[] = [];

  for (const action of check.events.keys()) {
    if (written.has(action) || seen.skip.has(action)) continue;

    const found = expected.get(action);
    const rare = seen.rare.has(action);
    const error = found?.required === true && !rare;

    findings.push({
      level: error ? 'error' : 'warning',
      check: 'not_written',
      message: `${action} is defined but has no entries in ${counted(days, 'day')}${
        found === undefined ? '' : ` (${found.control} ${found.required ? 'expects' : 'lists'} it)`
      }. Is a call site missing?${error ? ' If it is rare, list it in rare.' : ''}`,
    });
  }

  return findings;
}

function healthFindings(health: Health): CoverageFinding[] {
  const findings: CoverageFinding[] = health.problems.map((problem) => ({
    level: 'error',
    check: 'tables',
    message: problem,
  }));

  if (health.oldestPendingMs !== null && health.oldestPendingMs > PENDING_WARN_MS) {
    findings.push({
      level: 'warning',
      check: 'sealing',
      message: `${counted(health.pending, 'entry waits', 'entries wait')} to be sealed, the oldest for ${Math.round(health.oldestPendingMs / 1000)} s: is the sealer running?`,
    });
  }

  for (const anchor of health.anchors) {
    if (anchor.oldestMs !== null && anchor.oldestMs > ANCHOR_WARN_MS) {
      findings.push({
        level: 'warning',
        check: 'anchors',
        message: `anchor ${anchor.name} is ${counted(anchor.behind, 'checkpoint')} behind`,
      });
    }

    if (anchor.disagrees > 0) {
      findings.push({
        level: 'warning',
        check: 'anchors',
        message: `anchor ${anchor.name} holds ${counted(anchor.disagrees, 'checkpoint that differs', 'checkpoints that differ')} from the database: run verify with anchors`,
      });
    }
  }

  for (const stream of health.streams) {
    if (stream.status === 'failing') {
      findings.push({
        level: 'warning',
        check: 'streams',
        message: `stream ${stream.streamId} of ${stream.tenantId} is failing: ${stream.lastError ?? 'no error kept'}`,
      });
    }
  }

  for (const warning of health.warnings) {
    findings.push({ level: 'warning', check: 'setup', message: warning });
  }

  return findings;
}

function unmarked(
  events: ReadonlyMap<string, EventHandle>,
  entries: readonly AuditEntryView[],
): CoverageFinding[] {
  const found = new Set<string>();

  for (const entry of entries) {
    const event = events.get(entry.action);

    if (event === undefined) continue;

    for (const field of unmarkedFields({
      event,
      changes: entry.changes,
      metadata: entry.metadata,
    })) {
      found.add(`${entry.action}: ${field}, with no privacy marker`);
    }
  }

  return [...found].map((message) => ({ level: 'warning', check: 'unmarked', message }));
}
