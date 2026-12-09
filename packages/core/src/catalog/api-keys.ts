/**
 * API keys: who made them, what they may do, and when they were refused.
 *
 * The key itself is never stored. `api_key.created` takes it as `metadata.token` only to keep a
 * keyed fingerprint, so a leaked key can be matched to the entry that created it.
 *
 * `api_key.used_denied` coalesces by key and scope: past 3 in an hour, only a count is kept.
 * A script that keeps calling something it may not call says nothing more with each try. A key
 * that tries many scopes, as a stolen key might, keeps one entry per scope.
 */
import * as v from 'valibot';
import { defineEvent, secret, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/** `expiresAt` is an ISO date, or `null` for a key that never expires. */
export const ApiKeyCreated = defineEvent('api_key.created', {
  target: 'api_key',
  changes: v.object({
    name: v.string(),
    scopes: v.array(v.string()),
    expiresAt: v.nullable(v.string()),
  }),
  metadata: v.object({ token: v.optional(v.string()) }),
  privacy: { 'metadata.token': secret({ mask: 'fingerprint' }) },
  describe: {
    en: (e) => d`${e.actor} created the API key ${e.target}`,
    de: (e) => d`${e.actor} hat den API-Schlüssel ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé la clé d'API ${e.target}`,
  },
});

/** The `api-key-scope-widened` default alert fires when `after` has a scope `before` lacks. */
export const ApiKeyScopesUpdated = defineEvent('api_key.scopes_updated', {
  target: 'api_key',
  changes: v.object({ scopes: v.array(v.string()) }),
  describe: {
    en: (e) => d`${e.actor} changed the scopes of the API key ${e.target}`,
    de: (e) => d`${e.actor} hat die Berechtigungen des API-Schlüssels ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié les autorisations de la clé d'API ${e.target}`,
  },
});

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
export const ApiKeyRevoked = defineEvent('api_key.revoked', {
  target: 'api_key',
  metadata: v.object({ reason: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  describe: {
    en: (e) => d`${e.actor} revoked the API key ${e.target}`,
    de: (e) => d`${e.actor} hat den API-Schlüssel ${e.target} widerrufen`,
    fr: (e) => d`${e.actor} a révoqué la clé d'API ${e.target}`,
  },
});

/** Log it with the key as the actor. `scope` is the one it lacked. */
export const ApiKeyUsedDenied = defineEvent('api_key.used_denied', {
  standalone: true,
  metadata: v.object({ scope: v.string(), resource: v.optional(v.string()) }),
  coalesce: {
    key: (e) => [e.actor.type === 'api_key' ? e.actor.key.id : null, e.metadata.scope ?? null],
    after: 3,
    window: '1h',
  },
  describe: {
    en: (e) => d`${e.actor} was refused: it lacks the scope ${e.metadata.scope}`,
    de: (e) => d`Zugriff für ${e.actor} verweigert: Die Berechtigung ${e.metadata.scope} fehlt`,
    fr: (e) => d`Accès refusé à ${e.actor} : l'autorisation ${e.metadata.scope} manque`,
  },
});
