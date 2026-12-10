import { AuditValidationError, parseFilter } from 'auditeur/filter';
import type { AuditEntryDTO, AuditSource, Preset } from 'auditeur';
import type { FilterAst } from 'auditeur/filter';
import { errorOf } from './error.js';

export type ExportFormat = 'csv' | 'ndjson';

export interface AuditLogOptions {
  source: AuditSource;
  /** Passed to the source, which describes entries in it. */
  locale?: string | undefined;
  /** Entries per page. Defaults to 50. */
  limit?: number;
  /** The filter to start with, as text. */
  filter?: string;
}

/**
 * The state of one audit log screen: the filter, the loaded entries and the selected one.
 * Blocks read it from context. A response that arrives after a newer request started is
 * dropped, so a slow page never replaces a newer filter's results.
 */
export class AuditLogState {
  readonly source: AuditSource;
  readonly limit: number;
  locale = $state<string | undefined>();
  /** The filter text last given to `setFilter`, which may not parse. */
  filterText = $state('');
  /** Why `filterText` does not parse, or `null`. */
  filterError = $state<string | null>(null);
  /** The filter of the loaded entries: the last one that parsed. */
  filter = $state.raw<FilterAst>({});
  entries = $state.raw<AuditEntryDTO[]>([]);
  nextCursor = $state<string | null>(null);
  loading = $state(false);
  /** True once a first page has loaded or failed. */
  loaded = $state(false);
  error = $state.raw<Error | null>(null);
  selected = $state.raw<AuditEntryDTO | null>(null);
  presets = $state.raw<Preset[]>([]);
  exporting = $state(false);
  readonly hasMore = $derived(this.nextCursor !== null);
  readonly empty = $derived(
    this.loaded && !this.loading && this.error === null && this.entries.length === 0,
  );

  #request = 0;

  constructor(options: AuditLogOptions) {
    this.source = options.source;
    this.limit = options.limit ?? 50;
    this.locale = options.locale;

    if (options.filter !== undefined) this.parse(options.filter);
  }

  get canExport(): boolean {
    return this.source.export !== undefined;
  }

  /**
   * Reads the filter text without loading. On an error, the text and the error are kept and
   * the applied filter stays as it was. Returns whether it parsed.
   */
  parse(text: string): boolean {
    this.filterText = text;

    try {
      this.filter = parseFilter(text);
      this.filterError = null;
      return true;
    } catch (error) {
      if (!(error instanceof AuditValidationError)) throw error;

      this.filterError = error.message;
      return false;
    }
  }

  /** Sets the filter and loads its first page, unless it does not parse. */
  async setFilter(text: string): Promise<void> {
    if (this.parse(text)) await this.refresh();
  }

  applyPreset(preset: Preset): Promise<void> {
    return this.setFilter(preset.filter);
  }

  async setLocale(locale: string | undefined): Promise<void> {
    if (locale === this.locale) return;

    this.locale = locale;
    await this.refresh();
  }

  /** Loads the first page of the applied filter again. */
  async refresh(): Promise<void> {
    const page = await this.#load(null);

    if (page === undefined) return;

    this.entries = page.entries;
    this.nextCursor = page.nextCursor;

    const selected = this.selected;

    if (selected !== null && !page.entries.some((entry) => entry.id === selected.id)) {
      this.selected = null;
    }
  }

  async loadMore(): Promise<void> {
    if (this.nextCursor === null || this.loading) return;

    const page = await this.#load(this.nextCursor);

    if (page === undefined) return;

    this.entries = [...this.entries, ...page.entries];
    this.nextCursor = page.nextCursor;
  }

  select(entry: AuditEntryDTO | null): void {
    this.selected = entry;
  }

  /** Loads the source's presets, once. Without `presets` on the source, there are none. */
  async loadPresets(): Promise<void> {
    if (this.source.presets === undefined || this.presets.length > 0) return;

    this.presets = await this.source.presets();
  }

  /** The applied filter's entries as a file. Throws if the source cannot export. */
  async export(format: ExportFormat): Promise<Blob> {
    if (this.source.export === undefined) {
      throw new Error('This audit source has no export');
    }

    this.exporting = true;

    try {
      const body = await this.source.export({
        filter: this.filter,
        format,
        ...this.#localeInput(),
      });

      return body instanceof Blob ? body : await new Response(body).blob();
    } finally {
      this.exporting = false;
    }
  }

  async #load(cursor: string | null) {
    const request = ++this.#request;

    this.loading = true;
    this.error = null;

    try {
      const page = await this.source.query({
        filter: this.filter,
        cursor,
        limit: this.limit,
        ...this.#localeInput(),
      });

      return request === this.#request ? page : undefined;
    } catch (error) {
      if (request === this.#request) this.error = errorOf(error);

      return undefined;
    } finally {
      if (request === this.#request) {
        this.loading = false;
        this.loaded = true;
      }
    }
  }

  #localeInput(): LocaleInput {
    return this.locale === undefined ? {} : { locale: this.locale };
  }
}

interface LocaleInput {
  locale?: string;
}
