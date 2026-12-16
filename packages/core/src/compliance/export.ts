import { exportBundle } from '~/integrity/bundle.ts';
import { exportLines } from '~/query/export.ts';
import { parseFilter } from '~/query/filter.ts';
import type { VerifyingKey } from '~/integrity/signing.ts';
import type { FilterAst, TimeRange } from '~/query/filter.ts';
import type { PreparedRead, ReadDeps } from '~/query/read.ts';
import type { Evidence } from './evidence.ts';
import type { ControlMapping } from './types.ts';

/** One file of an evidence folder: its path in the folder, and its text, in chunks. */
export interface EvidenceFile {
  path: string;
  content: AsyncIterable<string>;
}

export interface EvidenceFolder {
  deps: ReadDeps;
  read: PreparedRead;
  control: ControlMapping;
  evidence: Evidence;
  keys: ReadonlyMap<string, VerifyingKey>;
}

/**
 * The folder an auditor gets: a README with the control, its limits and the counts, one CSV
 * per question with every matching entry, and a bundle to check the entries were not changed.
 */
export async function* evidenceFiles(folder: EvidenceFolder): AsyncGenerator<EvidenceFile> {
  const { deps, read, control, evidence } = folder;
  const period = { gte: evidence.period.from, lt: evidence.period.to };
  const sealed = await sealedRange(deps, read, period);

  yield { path: 'README.md', content: once(readme(evidence, sealed !== null)) };

  for (const [index, question] of control.evidence.entries()) {
    const filter: FilterAst = { ...parseFilter(question.filter), created: [period] };

    yield {
      path: `${String(index + 1).padStart(2, '0')}-${slug(question.question)}.csv`,
      content: exportLines(
        deps,
        { ...read, filter },
        { format: 'csv', run: { count: 0 }, exportedAt: evidence.generatedAt },
      ),
    };
  }

  if (sealed !== null) {
    yield {
      path: 'bundle.ndjson',
      content: exportBundle(deps.db, folder.keys, { tenantId: read.tenantId, ...sealed }),
    };
  }
}

interface SealedRange {
  from: number;
  to: number;
}

const PAGE = 1000;

/**
 * The first and last sealed entries of the period, by sequence: the bundle covers them and
 * what lies between, and stops at the next checkpoint.
 */
async function sealedRange(
  deps: ReadDeps,
  read: PreparedRead,
  period: TimeRange,
): Promise<SealedRange | null> {
  let from: number | null = null;
  let after: number | null = null;

  for (;;) {
    const page = await deps.db.query(read.tenantId, {
      filter: { created: [period] },
      order: 'sequence',
      limit: PAGE,
      after: after === null ? null : { sequence: after },
    });
    const last = page.at(-1)?.seal?.sequence;

    if (last === undefined) return from === null || after === null ? null : { from, to: after };

    from ??= page[0]!.seal!.sequence;

    if (page.length < PAGE) return { from, to: last };

    after = last;
  }
}

async function* once(text: string): AsyncGenerator<string> {
  yield text;
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-|-$/g, '')
      .slice(0, 60) || 'question'
  );
}

function readme(evidence: Evidence, bundled: boolean): string {
  const { control, pack } = evidence;
  const lines = [
    `# ${pack.name} ${control.id}: ${control.title}`,
    '',
    `Pack ${pack.id} ${pack.version}. ${pack.note}`,
    'This is evidence from an audit log. It is not a certification and not legal advice.',
    '',
    `- Tenant: ${evidence.tenantId}`,
    `- Period: ${evidence.period.text} (${evidence.period.from} to ${evidence.period.to}, end not included)`,
    `- Generated at ${evidence.generatedAt} by ${evidence.generatedBy}`,
    `- Logging started at: ${evidence.loggingStartedAt ?? 'unknown'}`,
  ];

  if (evidence.startsBeforeLogging) {
    lines.push(
      '',
      '**The period starts before logging started.** Nothing is backfilled: the counts cover only the part of the period after logging started.',
    );
  }

  lines.push('', '## What the control asks', '', control.asks, '', '## Answers', '');

  for (const [index, result] of evidence.results.entries()) {
    lines.push(
      `${index + 1}. ${result.question}: **${result.count}** ${result.count === 1 ? 'entry' : 'entries'}`,
      `   Filter: \`${result.filter}\``,
    );
  }

  lines.push('', '## Where the log stops', '', ...control.limits.map((limit) => `- ${limit}`));
  lines.push('', '## Checking the entries', '');
  if (bundled) {
    lines.push(
      '`bundle.ndjson` holds the sealed entries from the first to the last one of the period, up to the next signed checkpoint, so it may hold a few entries from outside the period. Check it with `npx auditeur verify --bundle bundle.ndjson --keys keys.json`, using the public keys the organisation publishes.',
    );
  } else {
    lines.push('No entry of the period is sealed yet, so there is no bundle.');
  }

  if (evidence.checkpoint !== null) {
    lines.push(
      '',
      `Newest signed checkpoint: sequence ${evidence.checkpoint.sequence}, made ${evidence.checkpoint.createdAt}, key ${evidence.checkpoint.keyId}.`,
    );
  }

  return `${lines.join('\n')}\n`;
}
