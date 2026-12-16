import { createContext } from 'svelte';
import type { AuditLogState } from './audit-log.svelte.js';
import type { AuditStreamsState } from './audit-streams.svelte.js';

/** The log state the root block shares with every block inside it. */
export const [getAuditLogContext, setAuditLogContext] = createContext<AuditLogState>();

/** The stream state the root stream block shares with every block inside it. */
export const [getAuditStreamsContext, setAuditStreamsContext] = createContext<AuditStreamsState>();
