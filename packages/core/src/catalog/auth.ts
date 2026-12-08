/**
 * Sign-in and account security events.
 *
 * Logins, logouts and blocks are `standalone`: they often happen inside an auth library, with
 * no transaction of yours to join. The changes to an account (MFA, password) are not: log them
 * in the transaction that makes the change.
 *
 * `auth.login_failed` coalesces repeats of the same identifier from the same IP: past 5 in
 * 10 minutes, only a count is kept. A different identifier or IP is never folded in, so a
 * credential-stuffing run (many identifiers) keeps one entry per identifier. Copy the event
 * without `coalesce` if you need every attempt one by one.
 */
import { defineEvent, pii } from '~/events/index.ts';
import { d } from '~/query/describe.ts';
import { array, boolean, number, object, oneOf, optional, string } from './schema.ts';

export const AuthLoginSucceeded = defineEvent('auth.login_succeeded', {
  standalone: true,
  /** `method`: such as `password`, `passkey`, `sso`, `oauth` or `magic_link`. */
  metadata: object({ method: string(), mfa: optional(boolean()) }),
  describe: {
    en: (e) => d`${e.actor} logged in`,
    de: (e) => d`${e.actor} hat sich angemeldet`,
    fr: (e) => d`Connexion de ${e.actor}`,
  },
});

/**
 * The actor is usually `anonymous`. Pass `affectedUser` when the identifier belongs to an
 * account: the identifier is then encrypted under that person's key, so erasing them hides it.
 */
export const AuthLoginFailed = defineEvent('auth.login_failed', {
  standalone: true,
  affectedUser: 'optional',
  /** `reason`: such as `invalid_credentials`, `mfa_failed` or `account_disabled`. */
  metadata: object({ identifier: string(), reason: string() }),
  privacy: { 'metadata.identifier': pii('affectedUser') },
  coalesce: {
    key: (e) => [e.origin?.ip ?? null, e.metadata.identifier ?? null],
    after: 5,
    window: '10m',
  },
  describe: {
    en: (e) => d`A login as ${e.metadata.identifier} failed`,
    de: (e) => d`Anmeldung als ${e.metadata.identifier} fehlgeschlagen`,
    fr: (e) => d`Échec de la connexion en tant que ${e.metadata.identifier}`,
  },
});

/** A rate limit or lock stopped a login before the password was checked. */
export const AuthLoginBlocked = defineEvent('auth.login_blocked', {
  standalone: true,
  affectedUser: 'optional',
  /** `reason`: such as `too_many_attempts`, `account_locked` or `ip_blocked`. */
  metadata: object({ identifier: string(), reason: string(), until: optional(string()) }),
  privacy: { 'metadata.identifier': pii('affectedUser') },
  describe: {
    en: (e) => d`A login as ${e.metadata.identifier} was blocked`,
    de: (e) => d`Anmeldung als ${e.metadata.identifier} wurde blockiert`,
    fr: (e) => d`Connexion en tant que ${e.metadata.identifier} bloquée`,
  },
});

export const AuthLogout = defineEvent('auth.logout', {
  standalone: true,
  describe: {
    en: (e) => d`${e.actor} logged out`,
    de: (e) => d`${e.actor} hat sich abgemeldet`,
    fr: (e) => d`Déconnexion de ${e.actor}`,
  },
});

/** `method`: such as `totp`, `webauthn` or `sms`. */
export const AuthMfaEnabled = defineEvent('auth.mfa_enabled', {
  affectedUser: 'required',
  metadata: object({ method: string() }),
  describe: {
    en: (e) => d`${e.actor} turned on two-factor authentication for ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Zwei-Faktor-Authentifizierung für ${e.affectedUser} aktiviert`,
    fr: (e) => d`${e.actor} a activé l'authentification à deux facteurs pour ${e.affectedUser}`,
  },
});

export const AuthMfaDisabled = defineEvent('auth.mfa_disabled', {
  affectedUser: 'required',
  metadata: object({ method: string() }),
  describe: {
    en: (e) => d`${e.actor} turned off two-factor authentication for ${e.affectedUser}`,
    de: (e) =>
      d`${e.actor} hat die Zwei-Faktor-Authentifizierung für ${e.affectedUser} deaktiviert`,
    fr: (e) => d`${e.actor} a désactivé l'authentification à deux facteurs pour ${e.affectedUser}`,
  },
});

/** The password itself is never part of the event. `reset` is true for a reset link. */
export const AuthPasswordChanged = defineEvent('auth.password_changed', {
  affectedUser: 'required',
  metadata: object({ reset: boolean() }),
  describe: {
    en: (e) => d`${e.actor} changed the password of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat das Passwort von ${e.affectedUser} geändert`,
    fr: (e) => d`${e.actor} a modifié le mot de passe de ${e.affectedUser}`,
  },
});

/** `reason`: such as `password_changed`, `user` or `admin`. */
export const AuthSessionsRevoked = defineEvent('auth.sessions_revoked', {
  standalone: true,
  affectedUser: 'required',
  metadata: object({ count: optional(number()), reason: optional(string()) }),
  describe: {
    en: (e) => d`${e.actor} ended the sessions of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Sitzungen von ${e.affectedUser} beendet`,
    fr: (e) => d`${e.actor} a fermé les sessions de ${e.affectedUser}`,
  },
});

/** The target is the connection, named after its provider, such as `Okta`. */
export const AuthSsoEnabled = defineEvent('auth.sso_enabled', {
  target: 'sso_connection',
  metadata: object({ protocol: oneOf(['saml', 'oidc']), domains: optional(array(string())) }),
  describe: {
    en: (e) => d`${e.actor} turned on single sign-on with ${e.target}`,
    de: (e) => d`${e.actor} hat Single Sign-on über ${e.target} aktiviert`,
    fr: (e) => d`${e.actor} a activé l'authentification unique via ${e.target}`,
  },
});
