import { questionIn } from '~/compliance/evidence.ts';
import type { CompliancePack } from '~/compliance/types.ts';
import type { StreamView } from '~/delivery/streams.ts';
import type { AuditPageDTO } from '~/query/dto.ts';
import type { FilterAst } from '~/query/filter.ts';
import type { CreateStreamInputValue, UpdateStreamInputValue } from '~/schemas/source.ts';

/** A saved question: a filter with a name a person understands. */
export interface Preset {
  question: string;
  /** A filter string, as in `query()`. */
  filter: string;
  /** The control it answers, such as `CC6.3`, when it comes from a pack. */
  control?: string;
}

/**
 * What the audit log UI needs from the server. Plain async functions: the app fulfils them
 * however it likes (SvelteKit remote functions, a `+server.ts` and `fetch`, tRPC…). Permission
 * and tenant checks happen in `audit.query()` and `audit.export()`, not here.
 */
export interface AuditSource {
  query(input: {
    filter: FilterAst;
    cursor?: string | null;
    limit: number;
    locale?: string;
  }): Promise<AuditPageDTO>;
  export?(input: {
    filter: FilterAst;
    format: 'csv' | 'ndjson';
    locale?: string;
  }): Promise<Blob | ReadableStream<Uint8Array>>;
  /** `locale` is the reader's, for the questions' language. */
  presets?(input: { locale?: string }): Promise<Preset[]>;
}

/** A stream as the UI sees it: never its destination's settings, which hold credentials. */
export type StreamDTO = StreamView;

export type StreamUpdateInput = Omit<UpdateStreamInputValue, 'id'>;

/** What the stream management UI needs from the server. */
export interface AuditStreamsSource {
  list(): Promise<StreamDTO[]>;
  create(input: CreateStreamInputValue): Promise<StreamDTO>;
  update(id: string, input: StreamUpdateInput): Promise<StreamDTO>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Sends one sample entry, so a person can check the settings before waiting for real ones. */
  test(id: string): Promise<StreamTestResult>;
}

export interface StreamTestResult {
  ok: boolean;
  error?: string;
}

/**
 * A pack's evidence questions as presets, in the pack's order, each filter once. The questions
 * are in `locale` when the pack has it, else in English.
 */
export function presetsOf(pack: CompliancePack, locale?: string): Preset[] {
  const seen = new Set<string>();
  const presets: Preset[] = [];

  for (const control of pack.controls) {
    for (const evidence of control.evidence) {
      if (seen.has(evidence.filter)) continue;

      seen.add(evidence.filter);
      presets.push({
        question: questionIn(evidence, locale),
        filter: evidence.filter,
        control: control.id,
      });
    }
  }

  return presets;
}
