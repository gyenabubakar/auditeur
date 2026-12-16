import { AuditConfigError } from '~/errors.ts';
import type { EventHandle } from '~/events/index.ts';

export interface RetentionOptions {
  /** How long each tier keeps its entries: `90d`, `12w`, `18m` (months) or `7y`. */
  tiers: Record<string, string>;
  /** The tier of events that name none. Each entry stores its tier when it is written. */
  default: string;
}

const DURATION = /^([1-9]\d{0,3})([dwmy])$/;
const TIER_NAME = /^[a-z][a-z0-9_]*$/;

export function checkRetention(
  retention: RetentionOptions | undefined,
  events: Iterable<EventHandle>,
): void {
  if (retention === undefined) return;

  const tiers = Object.keys(retention.tiers ?? {});

  if (tiers.length === 0) throw new AuditConfigError('retention.tiers needs at least one tier');

  for (const [tier, duration] of Object.entries(retention.tiers)) {
    if (!TIER_NAME.test(tier)) {
      throw new AuditConfigError(`retention tier "${tier}": use lowercase letters, digits and _`);
    }

    if (typeof duration !== 'string' || !DURATION.test(duration)) {
      throw new AuditConfigError(
        `retention tier "${tier}": "${String(duration)}" is not a duration such as 90d, 12w, 18m or 7y`,
      );
    }
  }

  if (!tiers.includes(retention.default)) {
    throw new AuditConfigError(`retention.default "${retention.default}" is not one of the tiers`);
  }

  for (const event of events) {
    const tier = event.options.tier;

    if (tier !== undefined && !tiers.includes(tier)) {
      throw new AuditConfigError(`${event.action}: tier "${tier}" is not in retention.tiers`);
    }
  }
}

/** The time `duration` before `now`, in UTC. Months and years are calendar ones. */
export function cutoff(now: string, duration: string): string {
  const [, amount, unit] = DURATION.exec(duration)!;
  const date = new Date(now);
  const n = Number(amount);

  if (unit === 'd') date.setUTCDate(date.getUTCDate() - n);
  else if (unit === 'w') date.setUTCDate(date.getUTCDate() - 7 * n);
  else monthsBack(date, unit === 'm' ? n : 12 * n);

  return date.toISOString();
}

/** 31 March less a month is the last day of February, never 3 March: never purge early. */
function monthsBack(date: Date, months: number): void {
  const day = date.getUTCDate();

  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);

  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();

  date.setUTCDate(Math.min(day, last));
}
