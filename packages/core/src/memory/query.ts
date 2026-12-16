import type { AdapterQuery, ResolvedFilter, StoredEntry } from '~/adapter.ts';

/** When the entry happened: the caller's time for external entries, else the record time. */
function timeOf(entry: StoredEntry): string {
  return entry.index.occurredAt ?? entry.recordedAt;
}

/** `true` when the entry matches every key of the filter, and one value of each. */
export function matches(entry: StoredEntry, filter: ResolvedFilter): boolean {
  const { index } = entry;

  return (
    anyOf(filter.actor, (id) => index.actorId === id) &&
    anyOf(filter.actorType, (type) => index.actorType === type) &&
    anyOf(filter.action, (action) => actionMatches(index.action, action)) &&
    anyOf(filter.outcome, (outcome) => index.outcome === outcome) &&
    anyOf(filter.affectedUser, (id) => index.affectedUserId === id) &&
    anyOf(filter.target, (target) => index.targetType === target || index.targetId === target) &&
    anyOf(filter.changed, (field) => index.changedFields.includes(field)) &&
    anyOf(filter.country, (country) => index.country === country) &&
    anyOf(filter.requestId, (id) => index.requestId === id) &&
    anyOf(filter.call, (id) => index.callId === id) &&
    anyOf(filter.agent, (id) => index.agentId === id) &&
    anyOf(filter.agentName, (name) => index.agentName === name) &&
    anyOf(
      filter.created,
      (range) =>
        (range.gte === undefined || timeOf(entry) >= range.gte) &&
        (range.lt === undefined || timeOf(entry) < range.lt),
    ) &&
    (filter.sealed === undefined || (entry.seal !== null) === filter.sealed)
  );
}

/** A page of matching entries, in the query's order, after its cursor. */
export function page(entries: StoredEntry[], query: AdapterQuery): StoredEntry[] {
  const { after } = query;
  let found = entries.filter((entry) => matches(entry, query.filter));

  if (query.order === 'sequence') {
    found = found
      .filter((entry) => entry.seal !== null)
      .sort((a, b) => a.seal!.sequence - b.seal!.sequence);

    if (after !== null && 'sequence' in after) {
      found = found.filter((entry) => entry.seal!.sequence > after.sequence);
    }
  } else {
    found = found.sort(newestFirst);

    if (after !== null && 'time' in after) {
      found = found.filter((entry) => newestFirst(entry, { time: after.time, id: after.id }) > 0);
    }
  }

  return found.slice(0, query.limit);
}

interface Position {
  time: string;
  id: string;
}

/** Negative when `a` comes first: the newer, then the larger id. */
function newestFirst(a: StoredEntry | Position, b: StoredEntry | Position): number {
  const timeA = 'time' in a ? a.time : timeOf(a);
  const timeB = 'time' in b ? b.time : timeOf(b);

  if (timeA !== timeB) return timeA > timeB ? -1 : 1;

  if (a.id === b.id) return 0;

  return a.id > b.id ? -1 : 1;
}

function anyOf<T>(values: readonly T[] | undefined, test: (value: T) => boolean): boolean {
  return values === undefined || values.some(test);
}

function actionMatches(action: string, wanted: string): boolean {
  if (wanted === '*') return true;

  return wanted.endsWith('.*') ? action.startsWith(wanted.slice(0, -1)) : action === wanted;
}
