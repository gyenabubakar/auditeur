import { presetsOf, toDTOPage } from 'auditeur';
import { soc2 } from 'auditeur/packs/soc2';
import { QueryInput } from 'auditeur/schemas';
import { audit } from '#lib/server/audit/audit.ts';
import { accessPack } from '#lib/server/audit/events.ts';
import { signedInContext, signedInMember } from '#lib/server/audit/reader.ts';
import { command, query } from '$app/server';

/**
 * One page of entries, read as the signed-in member. A command, not a query: a remote query
 * answers a second call with the same input from its cache, so "Try again" and a refresh would
 * not read again. And every read is logged, as `audit_log.viewed`.
 */
export const readAudit = command(QueryInput, async (input) =>
  toDTOPage(await audit.bind(signedInContext()).query(input)),
);

/** The questions the presets block offers: this app's own pack, then SOC 2's. */
export const auditPresets = query(() => {
  signedInMember();

  return [...presetsOf(accessPack), ...presetsOf(soc2)];
});
