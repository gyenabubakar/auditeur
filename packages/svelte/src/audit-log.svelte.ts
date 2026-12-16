import { AuditFilterError, parseFilter } from 'auditeur/filter';
import type { AuditEntryDTO, AuditPageDTO, AuditSource, Preset } from 'auditeur';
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
  /** Why `filterText` does not parse, or `null`. Show it with `filterErrorText`. */
  filterError = $state.raw<AuditFilterError | null>(null);
  /** The filter of the loaded entries: the last one that parsed. */
  filter = $state.raw<FilterAst>({});
  entries = $state.raw<AuditEntryDTO[]>([]);
  nextCursor = $state<string | null>(null);
  loading = $state(false);
  /** True while the next page loads; `loading` is true then too. */
  loadingMore = $state(false);
  /** True once a first page has loaded or failed. */
  loaded = $state(false);
  error = $state.raw<Error | null>(null);
  selected = $state.raw<AuditEntryDTO | null>(null);
  presets = $state.raw<Preset[]>([]);
  /** The locale the presets were last asked for; `null` before the first load. */
  #presetsLocale: string | undefined | null = null;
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
      if (!(error instanceof AuditFilterError)) throw error;

      this.filterError = error;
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

    // The questions follow the locale once loaded; a failed reload keeps the old ones.
    if (this.#presetsLocale !== null) this.loadPresets().catch(() => {});

    await this.refresh();
  }

  /** Loads the first page of the applied filter again. */
  async refresh(): Promise<void> {
    const loaded = await this.#load(null, (page) => {
      this.entries = page.entries;
      this.nextCursor = page.nextCursor;

      const selected = this.selected;

      if (selected !== null && !page.entries.some((entry) => entry.id === selected.id)) {
        this.selected = null;
      }
    });

    // The rows shown were for another filter or are out of date: an error replaces them.
    if (!loaded && this.error !== null) {
      this.entries = [];
      this.nextCursor = null;
    }
  }

  async loadMore(): Promise<void> {
    if (this.nextCursor === null || this.loading) return;

    await this.#load(this.nextCursor, (page) => {
      this.entries = [...this.entries, ...page.entries];
      this.nextCursor = page.nextCursor;
    });
  }

  select(entry: AuditEntryDTO | null): void {
    this.selected = entry;
  }

  /**
   * Loads the source's presets, once per locale. Without `presets` on the source, there are
   * none.
   */
  async loadPresets(): Promise<void> {
    const locale = this.locale;

    if (this.source.presets === undefined || this.#presetsLocale === locale) return;

    this.#presetsLocale = locale;

    let presets: Preset[];

    try {
      presets = await this.source.presets(locale === undefined ? {} : { locale });
    } catch (error) {
      // So the next call tries again.
      if (this.#presetsLocale === locale) this.#presetsLocale = null;

      throw error;
    }

    // A newer locale's load replaces this one.
    if (this.#presetsLocale === locale) this.presets = presets;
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

  /**
   * Queries a page and gives it to `apply`, unless a newer request started. `loading` stays
   * true until the page is applied, so nothing sees the old rows as loaded. True once applied.
   */
  async #load(cursor: string | null, apply: (page: AuditPageDTO) => void): Promise<boolean> {
    const request = ++this.#request;

    this.loading = true;
    this.loadingMore = cursor !== null;
    this.error = null;

    try {
      const page = await this.source.query({
        filter: this.filter,
        cursor,
        limit: this.limit,
        ...this.#localeInput(),
      });

      if (request !== this.#request) return false;

      apply(page);

      return true;
    } catch (error) {
      if (request === this.#request) this.error = errorOf(error);

      return false;
    } finally {
      if (request === this.#request) {
        this.loading = false;
        this.loadingMore = false;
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
