/**
 * A compliance pack: which events and questions show that a control works. Plain data, with no
 * code, so anyone can write one for an internal policy or another standard. Packs point at
 * evidence; they do not certify anything and are not legal advice.
 */
export interface CompliancePack {
  /** Short and stable, such as `soc2`: `evidence({ pack })` uses it. */
  id: string;
  name: string;
  /** The pack's own version, apart from the library's: a standard can change on its own. */
  version: string;
  source: PackSource;
  controls: readonly ControlMapping[];
  /**
   * The shortest time the pack's events should be kept, such as `1y`. A shorter retention tier
   * for one of them is a warning at startup and in `coverage()`.
   */
  retention?: { minimum: string };
  /** Alert rule ids the pack expects, such as those of `defaultAlerts()`. */
  alerts?: readonly string[];
}

export interface PackSource {
  title: string;
  url?: string;
  /** How the criteria are written here, such as "paraphrased, not quoted". */
  note: string;
}

export interface ControlMapping {
  /** The control's id in the standard, such as `CC6.3`. */
  id: string;
  title: string;
  /** What the system must be able to show for this control. */
  asks: string;
  /** The actions that are evidence for it. Each must be a registered event. */
  events: readonly string[];
  /**
   * Actions that are evidence only when the app uses the feature behind them, such as SSO or AI
   * agents. They need not be registered. A name that is neither registered nor in the catalog is
   * an error, so a typo fails. Evidence questions may use them.
   */
  optional?: readonly string[];
  evidence: readonly EvidenceQuestion[];
  /** Where the log stops: what this evidence does not show. */
  limits: readonly string[];
}

export interface EvidenceQuestion {
  /** The question an auditor asks, such as "Show every privilege change in the period". */
  question: string;
  /** The question in other languages, keyed by locale such as `de` or `pt-BR`. */
  translations?: Readonly<Record<string, string>>;
  /** A filter, as in `query()`. It must not use `created:`: the period sets it. */
  filter: string;
}
