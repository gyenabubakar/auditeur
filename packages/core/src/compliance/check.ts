import { cutoff } from '~/lifecycle/retention.ts';
import { parseFilter } from '~/query/filter.ts';
import type { EventHandle } from '~/events/types.ts';
import type { RetentionOptions } from '~/lifecycle/retention.ts';
import { CATALOG_ACTIONS } from './catalog-actions.ts';
import type { CompliancePack, ControlMapping } from './types.ts';

export interface PackProblem {
  level: 'error' | 'warning';
  /** `true` for a retention shorter than the pack asks for. */
  retention?: boolean;
  pack: string;
  /** The control, when the problem is in one. */
  control?: string;
  message: string;
}

export interface PackCheck {
  packs: readonly CompliancePack[];
  events: ReadonlyMap<string, EventHandle>;
  alertIds: ReadonlySet<string>;
  retention: RetentionOptions | undefined;
}

/** Where the catalog defines the events of each action category. */
const CATALOG: Readonly<Record<string, string>> = {
  auth: 'auditeur/events/auth',
  member: 'auditeur/events/members',
  api_key: 'auditeur/events/api-keys',
  agent: 'auditeur/events/agents',
  impersonation: 'auditeur/events/impersonation',
  workspace: 'auditeur/events/workspace',
  data: 'auditeur/events/data',
  incident: 'auditeur/events/incident',
};

const FAR_PAST = '2000-01-01T00:00:00.000Z';
const DURATION = /^([1-9]\d{0,3})([dwmy])$/;

/** Typed pack data. It returns the pack as it is: `auditeur({ packs })` checks it. */
export function definePack(pack: CompliancePack): CompliancePack {
  return pack;
}

/**
 * What is wrong with the packs for this instance: events the log never writes, filters that do
 * not parse, alerts that are not set up (errors), and retention shorter than a pack asks for
 * (warnings).
 */
export function checkPacks(check: PackCheck): PackProblem[] {
  const problems: PackProblem[] = [];
  const ids = new Set<string>();

  for (const pack of check.packs) {
    if (ids.has(pack.id)) {
      problems.push({ level: 'error', pack: pack.id, message: `Two packs have the id ${pack.id}` });
    }

    ids.add(pack.id);
    problems.push(...packProblems(pack, check));
  }

  return problems;
}

function packProblems(pack: CompliancePack, check: PackCheck): PackProblem[] {
  const problems: PackProblem[] = [];
  const controls = new Set<string>();

  for (const control of pack.controls) {
    const messages = controlProblems(control, check);

    if (controls.has(control.id)) messages.unshift(`Two controls have the id ${control.id}`);

    controls.add(control.id);
    problems.push(
      ...messages.map((message) => ({
        level: 'error' as const,
        pack: pack.id,
        control: control.id,
        message,
      })),
    );
  }

  for (const alert of pack.alerts ?? []) {
    if (!check.alertIds.has(alert)) {
      problems.push({
        level: 'error',
        pack: pack.id,
        message: `expects the alert rule ${alert}, which is not in the alerts option`,
      });
    }
  }

  problems.push(...retentionProblems(pack, check));

  return problems;
}

function controlProblems(control: ControlMapping, check: PackCheck): string[] {
  const messages: string[] = [];
  const optional = control.optional ?? [];
  const missing = control.events.filter((action) => !check.events.has(action));
  const unknown = optional.filter(
    (action) => !check.events.has(action) && !CATALOG_ACTIONS.has(action),
  );

  if (missing.length > 0) {
    messages.push(
      `expects ${missing.join(', ')}, which no registered event writes${suggest(missing)}`,
    );
  }

  if (
    control.events.length === 0 &&
    optional.length > 0 &&
    !optional.some((action) => check.events.has(action))
  ) {
    messages.push(
      `has no registered event: none of ${optional.join(', ')} is registered, so it has no evidence`,
    );
  }

  if (unknown.length > 0) {
    messages.push(
      `lists the optional ${unknown.join(', ')}, which is neither registered nor in the catalog`,
    );
  }

  for (const evidence of control.evidence) {
    try {
      const filter = parseFilter(evidence.filter);
      const unlisted = (filter.action ?? []).filter(
        (action) =>
          !action.endsWith('*') && !control.events.includes(action) && !optional.includes(action),
      );

      if (filter.created !== undefined) {
        messages.push(
          `"${evidence.question}": the filter must not use created:, the period sets it`,
        );
      }

      if (unlisted.length > 0) {
        messages.push(
          `"${evidence.question}" asks about ${unlisted.join(', ')}, which the control's events do not list`,
        );
      }
    } catch (error) {
      messages.push(
        `"${evidence.question}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return messages;
}

/** The actions a control points at: its events, then its optional ones. */
export function actionsOf(control: ControlMapping): readonly string[] {
  return [...control.events, ...(control.optional ?? [])];
}

function suggest(actions: readonly string[]): string {
  const modules = new Set(actions.flatMap((action) => CATALOG[action.split('.')[0]!] ?? []));

  return modules.size === 0 ? '' : ` (the catalog has them: ${[...modules].join(', ')})`;
}

function retentionProblems(pack: CompliancePack, check: PackCheck): PackProblem[] {
  const minimum = pack.retention?.minimum;
  const retention = check.retention;

  if (minimum === undefined) return [];

  if (!DURATION.test(minimum)) {
    return [
      {
        level: 'error',
        pack: pack.id,
        message: `retention.minimum must be a duration such as 90d, 12w, 18m or 7y, not "${minimum}"`,
      },
    ];
  }

  if (retention === undefined) return [];

  const keepUntil = cutoff(FAR_PAST, minimum);
  const problems: PackProblem[] = [];
  const actions = new Set(pack.controls.flatMap(actionsOf));

  for (const action of actions) {
    if (!check.events.has(action)) continue;

    const tier = check.events.get(action)?.options.tier ?? retention.default;
    const kept = retention.tiers[tier];

    // A tier keeps entries newer than its cutoff: a later cutoff is a shorter time.
    if (kept !== undefined && cutoff(FAR_PAST, kept) > keepUntil) {
      problems.push({
        level: 'warning',
        retention: true,
        pack: pack.id,
        message: `${action} is kept ${kept} (tier ${tier}), but the pack asks for at least ${minimum}`,
      });
    }
  }

  return problems;
}
