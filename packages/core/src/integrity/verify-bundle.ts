import { fromBase64Url } from '~/encoding.ts';
import type { ChainLink, Checkpoint } from '~/adapter.ts';
import { parseCheckpoint } from './checkpoint.ts';
import { importVerifyingKey } from './signing.ts';
import { ChainWalker, checkSignatures, Problems } from './walk.ts';
import type { BundleLine } from './bundle.ts';
import type { Jwks, VerifyingKey } from './signing.ts';
import type { VerifyProblem } from './walk.ts';

export interface VerifyBundleOptions {
  /**
   * The public keys you trust, such as the publisher's JWKS. Without them, the keys inside the
   * bundle are used, which only proves the bundle is consistent with itself.
   */
  publicKeys?: Jwks | Record<string, string | JsonWebKey>;
}

export interface BundleReport {
  /** No problem was found, and a signed checkpoint covers the whole range. */
  ok: boolean;
  tenantId: string | null;
  from: number | null;
  to: number | null;
  checked: number;
  checkpoints: number;
  /** A checkpoint signs the last entry of the range, so every entry in it is covered. */
  covered: boolean;
  problems: VerifyProblem[];
  truncated: boolean;
  notes: string[];
}

type Header = Extract<BundleLine, { type: 'auditeur.bundle' }>;
type LinkLine = Extract<BundleLine, { type: 'link' }>;

/** What a bundle check has read so far. */
class BundleRun {
  readonly problems = new Problems();
  readonly notes: string[] = [];
  readonly bundled = new Map<string, VerifyingKey>();
  readonly checkpoints = new Map<number, Checkpoint>();
  header: Header | null = null;
  walker: ChainWalker | null = null;
  number = 0;
  /** Links read but not walked yet: they are walked in batches, which is much faster. */
  private queued: ChainLink[] = [];

  async queue(link: ChainLink): Promise<void> {
    this.queued.push(link);

    if (this.queued.length >= 1000) await this.flush();
  }

  async flush(): Promise<void> {
    if (this.walker === null || this.queued.length === 0) return;

    const links = this.queued;

    this.queued = [];
    await this.walker.walkAll(links, false);
  }

  malformed(reason: string): void {
    this.problems.add({ kind: 'bundle_malformed', line: this.number, reason });
  }

  walkerFor(header: Header): ChainWalker {
    this.walker ??= new ChainWalker({
      tenantId: header.tenantId,
      from: header.from,
      checkpoints: this.checkpoints,
      problems: this.problems,
    });

    return this.walker;
  }
}

/**
 * Checks a bundle from `exportBundle()` without a database: every body hash, seal hash and
 * link, and every checkpoint signature. Takes the bundle as text, in chunks of any size.
 */
export async function verifyBundle(
  source: AsyncIterable<string> | Iterable<string>,
  options: VerifyBundleOptions = {},
): Promise<BundleReport> {
  const run = new BundleRun();
  const trusted = await trustedKeys(options.publicKeys);

  for await (const text of lines(source)) {
    run.number += 1;

    const parsed = parseLine(text);

    if (parsed === null) {
      run.malformed('not a bundle line');
    } else if (run.header === null) {
      if (parsed.type !== 'auditeur.bundle' || parsed.v !== 1) {
        run.malformed('no bundle header');
        break;
      }

      // An empty range would prove nothing while a checkpoint still made it look covered.
      if (parsed.from < 1 || parsed.from > parsed.to) {
        run.malformed('the range has no entries');
        break;
      }

      run.header = parsed;
    } else {
      await readLine(run, run.header, parsed);
    }
  }

  const { header } = run;

  if (header === null) {
    if (run.number === 0) run.malformed('empty bundle');

    return report(run, false);
  }

  const walker = run.walkerFor(header);

  await run.flush();
  walker.finish(header.to);

  let keys = trusted;

  if (keys === null) {
    keys = run.bundled;
    run.notes.push(
      "No public keys were given: the keys inside the bundle were used. Compare them with the publisher's published keys.",
    );
  }

  await checkSignatures(run.checkpoints.values(), keys, run.problems);

  const covered =
    run.checkpoints.has(header.to) &&
    walker.next > header.to &&
    walker.checked === header.to - header.from + 1;

  if (!covered) {
    run.notes.push('No checkpoint signs the last entry of the range, so it is not proven.');
  }

  return report(run, covered);
}

async function readLine(run: BundleRun, header: Header, line: BundleLine): Promise<void> {
  switch (line.type) {
    case 'key':
      try {
        run.bundled.set(line.jwk.kid, await importVerifyingKey(line.jwk.kid, line.jwk));
      } catch {
        run.malformed('unreadable key');
      }

      return;

    case 'checkpoint': {
      const checkpoint = parseCheckpoint(line);

      if (checkpoint === null || checkpoint.tenantId !== header.tenantId || run.walker !== null) {
        run.malformed('misplaced checkpoint');
      } else {
        run.checkpoints.set(checkpoint.sequence, checkpoint);
      }

      return;
    }

    case 'link': {
      run.walkerFor(header);

      if (line.sequence < header.from || line.sequence > header.to) {
        run.malformed('link out of range');

        return;
      }

      const link = toLink(header, line);

      if (link === null) run.malformed('body is not base64url');
      else await run.queue(link);

      return;
    }

    default:
      run.malformed('unknown line type');
  }
}

function toLink(header: Header, line: LinkLine): ChainLink | null {
  let body: Uint8Array<ArrayBuffer> | null = null;

  try {
    if (line.entry !== null) body = fromBase64Url(line.entry.body);
  } catch {
    return null;
  }

  return {
    sequence: line.sequence,
    eventId: line.eventId,
    prevHash: line.prevHash,
    hash: line.hash,
    sealedAt: line.sealedAt,
    entry:
      line.entry === null || body === null
        ? null
        : {
            tenantId: header.tenantId,
            id: line.eventId,
            format: 1,
            body,
            bodyHash: line.entry.bodyHash,
            // Bundles carry no search columns: the walk does not compare them.
            index: undefined as never,
            recordedAt: line.entry.recordedAt,
            seal: null,
          },
  };
}

function report(run: BundleRun, covered: boolean): BundleReport {
  return {
    ok: run.problems.list.length === 0 && covered,
    tenantId: run.header?.tenantId ?? null,
    from: run.header?.from ?? null,
    to: run.header?.to ?? null,
    checked: run.walker?.checked ?? 0,
    checkpoints: run.checkpoints.size,
    covered,
    problems: run.problems.list,
    truncated: run.problems.truncated,
    notes: run.notes,
  };
}

async function trustedKeys(
  given: VerifyBundleOptions['publicKeys'],
): Promise<Map<string, VerifyingKey> | null> {
  if (given === undefined) return null;

  const entries: [string, string | JsonWebKey][] =
    'keys' in given && Array.isArray(given.keys)
      ? (given as Jwks).keys.map((jwk) => [jwk.kid, jwk])
      : Object.entries(given as Record<string, string | JsonWebKey>);
  const keys = new Map<string, VerifyingKey>();

  for (const entry of entries) keys.set(entry[0], await importVerifyingKey(entry[0], entry[1]));

  return keys;
}

async function* lines(source: AsyncIterable<string> | Iterable<string>): AsyncGenerator<string> {
  let rest = '';

  for await (const chunk of source) {
    rest += chunk;

    let end = rest.indexOf('\n');

    while (end !== -1) {
      const text = rest.slice(0, end).trim();

      if (text !== '') yield text;

      rest = rest.slice(end + 1);
      end = rest.indexOf('\n');
    }
  }

  if (rest.trim() !== '') yield rest.trim();
}

function parseLine(text: string): BundleLine | null {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof value !== 'object' || value === null || !('type' in value)) return null;

  const line = value as BundleLine;

  switch (line.type) {
    case 'auditeur.bundle':
      return typeof line.tenantId === 'string' &&
        Number.isSafeInteger(line.from) &&
        Number.isSafeInteger(line.to)
        ? line
        : null;

    case 'key':
      return typeof line.jwk === 'object' && line.jwk !== null && typeof line.jwk.kid === 'string'
        ? line
        : null;

    case 'link':
      return validLink(line) ? line : null;

    default:
      return line;
  }
}

function validLink(line: LinkLine): boolean {
  const { entry } = line;

  return (
    Number.isSafeInteger(line.sequence) &&
    typeof line.eventId === 'string' &&
    typeof line.hash === 'string' &&
    typeof line.sealedAt === 'string' &&
    (line.prevHash === null || typeof line.prevHash === 'string') &&
    (entry === null ||
      (typeof entry === 'object' &&
        typeof entry.body === 'string' &&
        typeof entry.bodyHash === 'string' &&
        typeof entry.recordedAt === 'string'))
  );
}
