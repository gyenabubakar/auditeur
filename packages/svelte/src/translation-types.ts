/**
 * Every text the audit blocks show, in one language. Pass a built-in one, such as `de` from
 * `@auditeur/svelte/translations`, to a root block as `translation`, or write your own.
 */
export interface AuditTranslation {
  /** Which way the language reads. The blocks set it as `dir`. Defaults to `ltr`. */
  direction?: 'ltr' | 'rtl';
  log: AuditLogText;
  streams: AuditStreamsText;
  /** Why a typed filter does not parse, in the log's filter and a stream's. */
  filterErrors: FilterErrorText;
}

/** One text per `FilterProblem` code from `auditeur/filter`. */
export interface FilterErrorText {
  /** A word with no `key:`: there is no free-text search. */
  notAFilter(token: string): string;
  unknownKey(key: string): string;
  noValue(key: string): string;
  controlCharacters(key: string): string;
  /** A value its key does not take, such as `country:ghana`. Keyed by the filter key. */
  badValue: {
    sealed(value: string): string;
    actor_type(value: string): string;
    outcome(value: string): string;
    country(value: string): string;
    action(value: string): string;
    created(value: string): string;
  };
  /** A `created:` range that ends before it starts. */
  emptyRange(from: string, to: string): string;
  unclosedQuote: string;
}

export interface AuditLogText {
  filter: FilterText;
  presets: PresetsText;
  export: ExportText;
  columns: ColumnText;
  table: TableText;
  outcome: OutcomeText;
  actor: ActorText;
  /** The badge shown in place of a value the reader may not see. */
  hidden: HiddenText;
  empty: EmptyText;
  pagination: PaginationText;
  /** Read out while the first page loads. */
  loading: string;
  detail: DetailText;
  diff: DiffText;
}

export interface FilterText {
  label: string;
  placeholder: string;
  remove(term: string): string;
}

export interface PresetsText {
  button: string;
  list: string;
}

export interface ExportText {
  button(format: 'csv' | 'ndjson'): string;
  failed: string;
}

export interface ColumnText {
  occurredAt: string;
  recordedAt: string;
  actor: string;
  action: string;
  description: string;
  outcome: string;
  target: string;
  affectedUser: string;
  changes: string;
  country: string;
  requestId: string;
}

export interface TableText {
  label: string;
  retry: string;
  /** The title over the error when the first page fails. */
  failed: string;
  /** Shown under the rows when the next page fails. */
  moreFailed: string;
}

export interface OutcomeText {
  allowed: string;
  denied: string;
}

export interface ActorText {
  anonymous: string;
  /** Between the operator and the person they act as: "Sam as Tom". */
  impersonating: string;
  /** Between an agent and the person it acts for: "assistant for Ada". */
  onBehalfOf: string;
  /** Between an API key and the person who made it. */
  issuedBy: string;
  apiKey: string;
}

export interface HiddenText {
  pii: string;
  sensitive: string;
  erased: string;
}

export interface EmptyText {
  none: string;
  noMatch: string;
  /** The button that clears the filter when nothing matches. */
  clear: string;
}

export interface PaginationText {
  loaded(count: number): string;
}

export interface DetailText {
  /** The close button's name, read out by screen readers. */
  close: string;
  occurredAt: string;
  recordedAt: string;
  outcome: string;
  reason: string;
  actor: string;
  affectedUser: string;
  target: string;
  origin: string;
  request: string;
  sameRequest: string;
  seal: string;
  sealed(sequence: number, at: string): string;
  unsealed: string;
  changes: string;
  metadata: string;
}

export interface DiffText {
  field: string;
  before: string;
  after: string;
}

export interface AuditStreamsText {
  list: StreamListText;
  status: StreamStatusText;
  health: StreamHealthText;
  create: StreamCreateText;
  /** Each destination type's name and setting labels. Add the app's own types here. */
  destinations: Record<string, DestinationText>;
}

export interface StreamListText {
  label: string;
  destination: string;
  filter: string;
  allEntries: string;
  status: string;
  lastDelivery: string;
  never: string;
  actions: string;
  pause: string;
  resume: string;
  test: string;
  testSent: string;
  remove: string;
  confirmRemove: string;
  empty: string;
}

export interface StreamStatusText {
  active: string;
  paused: string;
  failing: string;
}

export interface StreamHealthText {
  healthy: string;
  failing(destination: string, failures: number): string;
  nextTry: string;
}

export interface StreamCreateText {
  title: string;
  type: string;
  filter: string;
  filterPlaceholder: string;
  submit: string;
  secretNote: string;
}

export interface DestinationText {
  label: string;
  /** By setting name, such as `apiKey`. */
  fields: Record<string, string>;
}
