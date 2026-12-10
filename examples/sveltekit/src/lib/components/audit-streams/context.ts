import { createContext } from 'svelte';
import type { FilterInputState } from '@auditeur/svelte';
import type { AuditTranslation } from '@auditeur/svelte/translations';
import type { Register } from '../audit-shared/registry.svelte.js';

/** The root's locale, for dates, and translation. */
export interface AuditStreamsView {
  readonly locale: string | undefined;
  readonly translation: AuditTranslation;
}

/** What `Destination` and `Filter` children give the create form. */
export interface CreateForm {
  addDestination: Register<string>;
  addFilter: Register<FilterInputState>;
  readonly filterError: string | null;
}

export const [getAuditStreamsView, setAuditStreamsView] = createContext<AuditStreamsView>();

export const [getCreateForm, setCreateForm] = createContext<CreateForm>();
