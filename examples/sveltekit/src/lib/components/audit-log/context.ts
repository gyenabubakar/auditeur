import { createContext } from 'svelte';
import type { AuditTranslation, ColumnText } from '@auditeur/svelte/translations';
import type { AuditEntryDTO, Preset, TargetView, UserView } from 'auditeur';
import type { Snippet } from 'svelte';
import type { Register } from '../audit-shared/registry.svelte.js';

/** The root's snippets, locale and translation, for every block inside it. */
export interface AuditLogView {
  readonly user: Snippet<[UserView]> | undefined;
  readonly target: Snippet<[TargetView]> | undefined;
  readonly locale: string | undefined;
  readonly translation: AuditTranslation;
}

/** A field a `Column` can show. */
export type Field = keyof ColumnText;

/** A column: a built-in field, or one of the app's own with a header and a cell. */
export interface ColumnSpec {
  readonly field: Field | undefined;
  readonly header: string | undefined;
  readonly width: string | undefined;
  readonly cell: Snippet<[AuditEntryDTO]> | undefined;
}

export const [getAuditLogView, setAuditLogView] = createContext<AuditLogView>();

/** Adds a column to the table, after the columns already there. */
export const [getColumns, setColumns] = createContext<Register<ColumnSpec>>();

/** Adds a question given as a `Preset` child of `Presets`. */
export const [getLocalPresets, setLocalPresets] = createContext<Register<Preset>>();
