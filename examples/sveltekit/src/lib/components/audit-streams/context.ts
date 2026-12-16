import { createContext } from 'svelte';
import type { FilterInputState } from '@auditeur/svelte';
import type { AuditTranslation } from '@auditeur/svelte/translations';
import type { AuditFilterError } from 'auditeur/filter';
import type { Register } from '../audit-shared/registry.svelte.js';
import type { DestinationType } from './destinations.js';

/** The root's locale, for dates, and translation. */
export interface AuditStreamsView {
  readonly locale: string | undefined;
  readonly translation: AuditTranslation;
}

/** What `Destination` and `Filter` children give the create form. */
export interface CreateForm {
  addDestination: Register<DestinationType>;
  addFilter: Register<FilterInputState>;
  /** Why the typed filter did not parse when the form was sent, or `null`. */
  readonly filterError: AuditFilterError | null;
}

export const [getAuditStreamsView, setAuditStreamsView] = createContext<AuditStreamsView>();

export const [getCreateForm, setCreateForm] = createContext<CreateForm>();
