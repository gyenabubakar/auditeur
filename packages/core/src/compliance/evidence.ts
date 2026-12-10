import { currentStore } from '~/context.ts';
import { AuditValidationError } from '~/errors.ts';
import { inLocale } from '~/query/describe.ts';
import { readerName } from '~/query/export.ts';
import { formatFilter, parseFilter } from '~/query/filter.ts';
import { prepareRead, readPage, resolveEmails } from '~/query/read.ts';
import { recordRead } from '~/query/reader.ts';
import type { Checkpoint } from '~/adapter.ts';
import type { FilterAst, TimeRange } from '~/query/filter.ts';
import type { PreparedRead, ReadDeps } from '~/query/read.ts';
import type { ReaderDeps } from '~/query/reader.ts';
import type { AuditEntryView } from '~/query/view.ts';
import { AuditLogEvidenceGenerated } from './events.ts';
import type { CompliancePack, ControlMapping, EvidenceQuestion } from './types.ts';

export interface EvidenceOptions {
  /** Defaults to the context's tenant. */
  tenantId?: string;
  /** A pack id given in `auditeur({ packs })`, such as `soc2`. */
  pack: string;
  /** A control id of that pack, such as `CC6.3`. */
  control: string;
  /** As in a `created:` filter, one closed range: `2026-03`, `2026`, `2026-01-01..2026-04-01`. */
  period: string;
  /** How many entries each answer includes, newest first, 0 to 1000. Defaults to 100. */
  sample?: number;
  /** For `description` and the questions. Defaults to `en`. */
  locale?: string;
}

export interface EvidenceResult {
  question: string;
  /** The filter that was run, with the period, as text. */
  filter: string;
  /** Every matching entry in the period, not only the sample. */
  count: number;
  /** The newest `sample` of them. */
  entries: AuditEntryView[];
}

export interface Evidence {
  pack: { id: string; name: string; version: string; note: string };
  control: Omit<ControlMapping, 'evidence'>;
  tenantId: string;
  period: { text: string; from: string; to: string };
  results: EvidenceResult[];
  generatedAt: string;
  generatedBy: string;
  /** The newest signed checkpoint, the proof of what the chain held when it was made. */
  checkpoint: Checkpoint | null;
  /** When Auditeur's tables were made: nothing older can be in the log. */
  loggingStartedAt: string | null;
  /**
   * `true` when the period starts before logging did: the counts then cover only part of it,
   * because nothing is backfilled.
   */
  startsBeforeLogging: boolean;
}

export interface EvidenceRun {
  deps: ReadDeps;
  read: PreparedRead;
  pack: CompliancePack;
  control: ControlMapping;
  options: EvidenceOptions;
  generatedAt: string;
  generatedBy: string;
}

const DEFAULT_SAMPLE = 100;
const MAX_SAMPLE = 1000;

/** The period as one closed time range. */
function periodOf(text: string): Required<TimeRange> {
  let ranges: TimeRange[] | undefined;

  try {
    ranges = parseFilter(`created:${text}`).created;
  } catch {
    ranges = undefined;
  }

  const range = ranges?.[0];

  if (ranges?.length !== 1 || range?.gte === undefined || range.lt === undefined) {
    throw new AuditValidationError(
      `period must be one closed range, such as 2026-03 or 2026-01-01..2026-04-01, not "${text}"`,
    );
  }

  return { gte: range.gte, lt: range.lt };
}

/**
 * Finds the pack and the control, and asks `authorize`, for the current context's reader, before
 * anything is read.
 */
export async function evidenceRun(
  deps: ReaderDeps,
  packs: readonly CompliancePack[],
  options: EvidenceOptions,
): Promise<EvidenceRun> {
  const reader = currentStore()?.context;
  const pack = packs.find((candidate) => candidate.id === options.pack);

  if (pack === undefined) {
    throw new AuditValidationError(
      `No pack ${options.pack} in the packs option (it has: ${packs.map((p) => p.id).join(', ') || 'none'})`,
    );
  }

  const control = pack.controls.find((candidate) => candidate.id === options.control);

  if (control === undefined) {
    throw new AuditValidationError(`The ${pack.id} pack has no control ${options.control}`);
  }

  const read = await prepareRead(
    deps.read,
    { ...(options.tenantId === undefined ? {} : { tenantId: options.tenantId }), reader },
    'evidence',
  );

  return {
    deps: deps.read,
    read,
    pack,
    control,
    options,
    generatedAt: await deps.read.db.now(),
    generatedBy: readerName(read),
  };
}

export interface EvidenceRecord {
  evidence: Evidence;
  exported: boolean;
  /** `false` when an export stopped early or failed. */
  complete: boolean;
}

/** Logs the evidence as `audit_log.evidence_generated`, as the reader. */
export async function recordEvidence(
  deps: ReaderDeps,
  run: EvidenceRun,
  how: EvidenceRecord,
): Promise<void> {
  const evidence = how.evidence;

  await recordRead(deps, run.read, {
    event: AuditLogEvidenceGenerated,
    metadata: {
      pack: run.pack.id,
      packVersion: run.pack.version,
      control: run.control.id,
      period: evidence.period.text,
      counts: evidence.results.map((result) => result.count),
      exported: how.exported,
      complete: how.complete,
    },
  });
}

/** The question in `locale`, falling back as event labels do, then to the English. */
export function questionIn(evidence: EvidenceQuestion, locale = 'en'): string {
  return inLocale({ ...evidence.translations, en: evidence.question }, locale) ?? evidence.question;
}

/** Runs each question of the control over the period, through the normal read path. */
export async function collectEvidence(run: EvidenceRun): Promise<Evidence> {
  const { deps, read, pack, control, options } = run;
  const sample = options.sample ?? DEFAULT_SAMPLE;

  if (!Number.isSafeInteger(sample) || sample < 0 || sample > MAX_SAMPLE) {
    throw new AuditValidationError(`sample must be a whole number from 0 to ${MAX_SAMPLE}`);
  }

  const period = periodOf(options.period);
  const keyStore = await deps.keyStore();
  const results: EvidenceResult[] = [];

  for (const evidence of control.evidence) {
    const filter: FilterAst = { ...parseFilter(evidence.filter), created: [period] };
    const question = { ...read, filter };
    const count = await deps.db.count(
      read.tenantId,
      await resolveEmails(deps.db, keyStore, question),
    );
    let entries: EvidenceResult['entries'] = [];

    if (sample !== 0) {
      const page = await readPage(deps, question, {
        limit: sample,
        ...(options.locale === undefined ? {} : { locale: options.locale }),
      });

      entries = page.entries;
    }

    results.push({
      question: questionIn(evidence, options.locale),
      filter: formatFilter(filter),
      count,
      entries,
    });
  }

  const checkpoint = await deps.db.latestCheckpoint(read.tenantId);
  const loggingStartedAt = await deps.db.loggingStartedAt();
  const { evidence: _questions, ...shown } = control;

  return {
    pack: { id: pack.id, name: pack.name, version: pack.version, note: pack.source.note },
    control: shown,
    tenantId: read.tenantId,
    period: { text: options.period, from: period.gte, to: period.lt },
    results,
    generatedAt: run.generatedAt,
    generatedBy: run.generatedBy,
    checkpoint,
    loggingStartedAt,
    startsBeforeLogging: loggingStartedAt !== null && period.gte < loggingStartedAt,
  };
}
