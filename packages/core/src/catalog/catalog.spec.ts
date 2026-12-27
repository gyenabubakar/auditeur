import { describe, expect, it } from 'vitest';
import { createInstance } from '~/auditeur.ts';
import { COMPLIANCE_EVENTS } from '~/compliance/events.ts';
import { defaultAlerts } from '~/delivery/alerts.ts';
import { DELIVERY_EVENTS } from '~/delivery/events.ts';
import { diff } from '~/diff.ts';
import { AuditConfigError } from '~/errors.ts';
import { defineEvent } from '~/events/index.ts';
import * as lifecycle from '~/lifecycle/events.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { writerOf } from '~/named-methods.ts';
import { toText } from '~/query/describe.ts';
import { INTERNAL_EVENTS } from '~/query/internal-events.ts';
import { TEST_KEK } from '~/testing/index.ts';
import type { Auditeur } from '~/auditeur-types.ts';
import type { DeliveryBatch } from '~/delivery/types.ts';
import type { ActorInput } from '~/events/index.ts';
import type { MemoryTx } from '~/memory/tx.ts';
import type { AuditEntryView } from '~/query/view.ts';
import * as agents from './agents.ts';
import * as apiKeys from './api-keys.ts';
import * as auth from './auth.ts';
import * as data from './data.ts';
import * as impersonation from './impersonation.ts';
import * as incident from './incident.ts';
import * as members from './members.ts';
import * as roles from './roles.ts';
import * as teams from './teams.ts';
import * as users from './users.ts';
import * as workspace from './workspace.ts';

const TENANT = 'tenant_acme';
const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' };
const ADA = { id: 'usr_ada', email: 'ada@example.com', name: 'Ada' };
const MASKED_READER = { id: 'usr_masked', email: 'masked@example.com', name: 'Masked' };
const ZOE_ACTOR: ActorInput = { type: 'user', user: ZOE };
const ORIGIN = { ip: '203.0.113.9' };
const MEMBER = { id: ADA.id, name: ADA.name };
const WORKSPACE = { id: 'ws_1', name: 'Acme' };
const KEY = { id: 'key_1', name: 'CI' };
const TEAM = { id: 'team_1', name: 'Support' };
const ROLE = { id: 'role_1', name: 'auditor' };
const AGENT = { id: 'conn_1', name: 'Claude' };

const EVENTS = {
  ...agents,
  ...auth,
  ...members,
  ...apiKeys,
  ...impersonation,
  ...workspace,
  ...data,
  ...incident,
  ...users,
  ...teams,
  ...roles,
};

type CatalogAudit = Auditeur<MemoryTx, typeof EVENTS>;

/** Every event defined in the catalog: `data.ts` also re-exports two from lifecycle. */
const CATALOG = Object.values(EVENTS).filter(
  (event) => !(lifecycle.LIFECYCLE_EVENTS as readonly unknown[]).includes(event),
);

const LOCALES = ['en', 'de', 'fr', 'es', 'pt-BR', 'ja', 'zh-CN', 'it', 'nl', 'ko', 'ar', 'he'];

/** Written out again, not imported, so a wrong word in the source fails. */
const DENIED: Record<string, string> = {
  en: 'Denied: ',
  de: 'Abgelehnt: ',
  fr: 'Refusé : ',
  es: 'Denegado: ',
  'pt-BR': 'Negado: ',
  ja: '拒否：',
  'zh-CN': '已拒绝：',
  it: 'Negato: ',
  nl: 'Geweigerd: ',
  ko: '거부됨: ',
  ar: 'مرفوض: ',
  he: 'נדחה: ',
};

interface Case {
  actor?: ActorInput;
  write: (audit: CatalogAudit, tx: MemoryTx) => Promise<unknown>;
  en: string;
  de: string;
  fr: string;
}

const CASES: Record<string, Case> = {
  'auth.login_succeeded': {
    write: (audit, tx) => audit.log.AuthLoginSucceeded({ tx, metadata: { method: 'password' } }),
    en: 'Zoë logged in',
    de: 'Zoë hat sich angemeldet',
    fr: 'Connexion de Zoë',
  },
  'auth.login_failed': {
    actor: { type: 'anonymous' },
    write: (audit) =>
      audit.log.AuthLoginFailed({
        affectedUser: ADA,
        metadata: { identifier: ADA.email, reason: 'invalid_credentials' },
      }),
    en: 'A login as ada@example.com failed',
    de: 'Anmeldung als ada@example.com fehlgeschlagen',
    fr: 'Échec de la connexion en tant que ada@example.com',
  },
  'auth.login_blocked': {
    actor: { type: 'anonymous' },
    write: (audit) =>
      audit.log.AuthLoginBlocked({
        affectedUser: ADA,
        metadata: { identifier: ADA.email, reason: 'too_many_attempts' },
      }),
    en: 'A login as ada@example.com was blocked',
    de: 'Anmeldung als ada@example.com wurde blockiert',
    fr: 'Connexion en tant que ada@example.com bloquée',
  },
  'auth.logout': {
    write: (audit) => audit.log.AuthLogout({}),
    en: 'Zoë logged out',
    de: 'Zoë hat sich abgemeldet',
    fr: 'Déconnexion de Zoë',
  },
  'auth.mfa_enabled': {
    write: (audit, tx) =>
      audit.log.AuthMfaEnabled({ tx, affectedUser: ADA, metadata: { method: 'totp' } }),
    en: 'Zoë turned on two-factor authentication for Ada',
    de: 'Zoë hat die Zwei-Faktor-Authentifizierung für Ada aktiviert',
    fr: "Zoë a activé l'authentification à deux facteurs pour Ada",
  },
  'auth.mfa_disabled': {
    write: (audit, tx) =>
      audit.log.AuthMfaDisabled({ tx, affectedUser: ADA, metadata: { method: 'totp' } }),
    en: 'Zoë turned off two-factor authentication for Ada',
    de: 'Zoë hat die Zwei-Faktor-Authentifizierung für Ada deaktiviert',
    fr: "Zoë a désactivé l'authentification à deux facteurs pour Ada",
  },
  'auth.password_changed': {
    write: (audit, tx) =>
      audit.log.AuthPasswordChanged({ tx, affectedUser: ADA, metadata: { reset: false } }),
    en: 'Zoë changed the password of Ada',
    de: 'Zoë hat das Passwort von Ada geändert',
    fr: 'Zoë a modifié le mot de passe de Ada',
  },
  'auth.sessions_revoked': {
    write: (audit) =>
      audit.log.AuthSessionsRevoked({ affectedUser: ADA, metadata: { count: 3, reason: 'admin' } }),
    en: 'Zoë ended the sessions of Ada',
    de: 'Zoë hat die Sitzungen von Ada beendet',
    fr: 'Zoë a fermé les sessions de Ada',
  },
  'auth.sso_enabled': {
    write: (audit, tx) =>
      audit.log.AuthSsoEnabled({
        tx,
        target: { id: 'sso_1', name: 'Okta' },
        metadata: { protocol: 'saml', domains: ['acme.com'] },
      }),
    en: 'Zoë turned on single sign-on with Okta',
    de: 'Zoë hat Single Sign-on über Okta aktiviert',
    fr: "Zoë a activé l'authentification unique via Okta",
  },
  'auth.sso_updated': {
    write: (audit, tx) =>
      audit.log.AuthSsoUpdated({
        tx,
        target: { id: 'sso_1', name: 'Okta' },
        changes: diff(
          { issuer: 'https://acme.okta.com', domains: ['acme.com'], domainVerified: true },
          {
            issuer: 'https://acme.okta.com',
            domains: ['acme.com', 'acme.dev'],
            domainVerified: false,
          },
        ),
        metadata: { configChanged: false },
      }),
    en: 'Zoë changed single sign-on with Okta',
    de: 'Zoë hat Single Sign-on über Okta geändert',
    fr: "Zoë a modifié l'authentification unique via Okta",
  },
  'auth.sso_domain_verified': {
    write: (audit, tx) =>
      audit.log.AuthSsoDomainVerified({
        tx,
        target: { id: 'sso_1', name: 'Okta' },
        metadata: { domains: ['acme.com'] },
      }),
    en: 'Zoë verified the domain of Okta',
    de: 'Zoë hat die Domain von Okta verifiziert',
    fr: 'Zoë a vérifié le domaine de Okta',
  },
  'auth.passkey_renamed': {
    write: (audit, tx) =>
      audit.log.AuthPasskeyRenamed({
        tx,
        affectedUser: ADA,
        changes: diff({ name: "Ada's phone" }, { name: 'Work laptop' }),
        metadata: { passkeyId: 'pk_1' },
      }),
    en: 'Zoë renamed a passkey of Ada',
    de: 'Zoë hat einen Passkey von Ada umbenannt',
    fr: "Zoë a renommé une clé d'accès de Ada",
  },
  'member.invited': {
    write: (audit, tx) =>
      audit.log.MemberInvited({
        tx,
        target: { id: 'inv_1' },
        metadata: { email: 'new@example.com', role: 'editor' },
      }),
    en: 'Zoë invited new@example.com as editor',
    de: 'Zoë hat new@example.com als editor eingeladen',
    fr: 'Zoë a invité new@example.com en tant que editor',
  },
  'member.joined': {
    actor: { type: 'user', user: ADA },
    write: (audit, tx) =>
      audit.log.MemberJoined({
        tx,
        target: MEMBER,
        affectedUser: ADA,
        metadata: { role: 'editor', invitationId: 'inv_1' },
      }),
    en: 'Ada joined the workspace as editor',
    de: 'Ada ist dem Workspace als editor beigetreten',
    fr: "Ada a rejoint l'espace de travail en tant que editor",
  },
  'member.role_updated': {
    write: (audit, tx) =>
      audit.log.MemberRoleUpdated({
        tx,
        target: MEMBER,
        affectedUser: ADA,
        changes: diff({ role: 'editor' }, { role: 'admin' }),
      }),
    en: 'Zoë changed the role of Ada to admin',
    de: 'Zoë hat die Rolle von Ada auf admin geändert',
    fr: 'Zoë a changé le rôle de Ada en admin',
  },
  'member.removed': {
    write: (audit, tx) =>
      audit.log.MemberRemoved({
        tx,
        target: MEMBER,
        affectedUser: ADA,
        metadata: { reason: 'left' },
      }),
    en: 'Zoë removed Ada',
    de: 'Zoë hat Ada entfernt',
    fr: 'Zoë a retiré Ada',
  },
  'member.support_note_added': {
    write: (audit, tx) =>
      audit.log.MemberSupportNoteAdded({
        tx,
        target: MEMBER,
        affectedUser: ADA,
        metadata: { note: 'Asked for a refund' },
      }),
    en: 'Zoë added a support note about Ada',
    de: 'Zoë hat eine Support-Notiz zu Ada hinzugefügt',
    fr: 'Zoë a ajouté une note de support sur Ada',
  },
  'api_key.created': {
    write: (audit, tx) =>
      audit.log.ApiKeyCreated({
        tx,
        target: KEY,
        changes: { before: null, after: { name: 'CI', scopes: ['read'], expiresAt: null } },
        metadata: { token: 'sk_live_0123456789abcdef' },
      }),
    en: 'Zoë created the API key CI',
    de: 'Zoë hat den API-Schlüssel CI erstellt',
    fr: "Zoë a créé la clé d'API CI",
  },
  'api_key.scopes_updated': {
    write: (audit, tx) =>
      audit.log.ApiKeyScopesUpdated({
        tx,
        target: KEY,
        changes: diff({ scopes: ['read'] }, { scopes: ['read', 'write'] }),
      }),
    en: 'Zoë changed the scopes of the API key CI',
    de: 'Zoë hat die Berechtigungen des API-Schlüssels CI geändert',
    fr: "Zoë a modifié les autorisations de la clé d'API CI",
  },
  'api_key.updated': {
    write: (audit, tx) =>
      audit.log.ApiKeyUpdated({
        tx,
        target: KEY,
        affectedUser: ADA,
        changes: diff({ enabled: true }, { enabled: false }),
      }),
    en: 'Zoë changed the API key CI',
    de: 'Zoë hat den API-Schlüssel CI geändert',
    fr: "Zoë a modifié la clé d'API CI",
  },
  'api_key.revoked': {
    write: (audit, tx) => audit.log.ApiKeyRevoked({ tx, target: KEY, metadata: {} }),
    en: 'Zoë revoked the API key CI',
    de: 'Zoë hat den API-Schlüssel CI widerrufen',
    fr: "Zoë a révoqué la clé d'API CI",
  },
  'api_key.expired': {
    actor: { type: 'system', name: 'better-auth' },
    write: (audit, tx) => audit.log.ApiKeyExpired({ tx, target: KEY, affectedUser: ADA }),
    en: 'The API key CI expired and was removed',
    de: 'Der API-Schlüssel CI ist abgelaufen und wurde entfernt',
    fr: "La clé d'API CI a expiré et a été supprimée",
  },
  'api_key.used_denied': {
    actor: { type: 'api_key', key: KEY, issuedBy: ZOE },
    write: (audit) =>
      audit.log.ApiKeyUsedDenied({ metadata: { scope: 'billing:write', resource: 'invoices' } }),
    en: 'API key CI was refused: it lacks the scope billing:write',
    de: 'Zugriff für API key CI verweigert: Die Berechtigung billing:write fehlt',
    fr: "Accès refusé à API key CI : l'autorisation billing:write manque",
  },
  'agent.tool_called': {
    actor: { type: 'agent', id: 'conn_1', name: 'Claude', verified: true, onBehalfOf: ADA },
    write: (audit) =>
      audit.log.AgentToolCalled({
        metadata: {
          tool: 'send_invoice',
          arguments: {},
          maskedArguments: ['id'],
          outcome: 'succeeded',
          durationMs: 12,
          readOnly: false,
        },
      }),
    en: 'Claude called the tool send_invoice',
    de: 'Claude hat das Tool send_invoice aufgerufen',
    fr: "Claude a appelé l'outil send_invoice",
  },
  'agent.tool_read': {
    actor: { type: 'agent', id: 'conn_1', name: 'Claude', verified: true, onBehalfOf: ADA },
    write: (audit) =>
      audit.log.AgentToolRead({
        metadata: {
          tool: 'list_invoices',
          arguments: {},
          maskedArguments: [],
          outcome: 'succeeded',
          durationMs: 3,
          readOnly: true,
        },
      }),
    en: 'Claude read data with the tool list_invoices',
    de: 'Claude hat mit dem Tool list_invoices Daten gelesen',
    fr: "Claude a consulté des données avec l'outil list_invoices",
  },
  'agent.connected': {
    write: (audit, tx) =>
      audit.log.AgentConnected({
        tx,
        target: AGENT,
        affectedUser: ADA,
        metadata: { scopes: ['invoices:read'], verified: true },
      }),
    en: 'Zoë connected the agent Claude',
    de: 'Zoë hat den Agenten Claude verbunden',
    fr: "Zoë a connecté l'agent Claude",
  },
  'agent.disconnected': {
    write: (audit, tx) =>
      audit.log.AgentDisconnected({ tx, target: AGENT, metadata: { reason: 'user_request' } }),
    en: 'Zoë disconnected the agent Claude',
    de: 'Zoë hat den Agenten Claude getrennt',
    fr: "Zoë a déconnecté l'agent Claude",
  },
  'agent.scopes_updated': {
    write: (audit, tx) =>
      audit.log.AgentScopesUpdated({
        tx,
        target: AGENT,
        changes: diff(
          { scopes: ['invoices:read'] },
          { scopes: ['invoices:read', 'invoices:write'] },
        ),
      }),
    en: 'Zoë changed the scopes of the agent Claude',
    de: 'Zoë hat die Berechtigungen des Agenten Claude geändert',
    fr: "Zoë a modifié les autorisations de l'agent Claude",
  },
  'agent.tools_updated': {
    write: (audit, tx) =>
      audit.log.AgentToolsUpdated({
        tx,
        target: AGENT,
        changes: diff({ tools: ['list_invoices'] }, { tools: ['list_invoices', 'send_invoice'] }),
      }),
    en: 'Zoë changed the tools of the agent Claude',
    de: 'Zoë hat die Tools des Agenten Claude geändert',
    fr: "Zoë a modifié les outils de l'agent Claude",
  },
  'impersonation.started': {
    actor: { type: 'impersonation', operator: ZOE, subject: ADA },
    write: (audit) =>
      audit.log.ImpersonationStarted({
        affectedUser: ADA,
        metadata: { reason: 'Ada asked for help', ticket: 'SUP-1' },
      }),
    en: 'Zoë started acting as Ada',
    de: 'Zoë hat begonnen, als Ada zu handeln',
    fr: 'Zoë a commencé à agir en tant que Ada',
  },
  'impersonation.ended': {
    actor: { type: 'impersonation', operator: ZOE, subject: ADA },
    write: (audit) => audit.log.ImpersonationEnded({ affectedUser: ADA }),
    en: 'Zoë stopped acting as Ada',
    de: 'Zoë hat aufgehört, als Ada zu handeln',
    fr: "Zoë a cessé d'agir en tant que Ada",
  },
  'workspace.created': {
    write: (audit, tx) => audit.log.WorkspaceCreated({ tx, target: WORKSPACE }),
    en: 'Zoë created the workspace Acme',
    de: 'Zoë hat den Workspace Acme erstellt',
    fr: "Zoë a créé l'espace de travail Acme",
  },
  'workspace.renamed': {
    write: (audit, tx) =>
      audit.log.WorkspaceRenamed({
        tx,
        target: WORKSPACE,
        changes: diff({ name: 'Acme Ltd' }, { name: 'Acme' }),
      }),
    en: 'Zoë renamed the workspace to Acme',
    de: 'Zoë hat den Workspace in Acme umbenannt',
    fr: "Zoë a renommé l'espace de travail en Acme",
  },
  'workspace.owner_transferred': {
    write: (audit, tx) =>
      audit.log.WorkspaceOwnerTransferred({
        tx,
        target: WORKSPACE,
        affectedUser: ADA,
        changes: diff({ ownerId: ZOE.id }, { ownerId: ADA.id }),
      }),
    en: 'Zoë transferred the workspace Acme to Ada',
    de: 'Zoë hat den Workspace Acme an Ada übertragen',
    fr: "Zoë a transféré l'espace de travail Acme à Ada",
  },
  'workspace.settings_updated': {
    write: (audit, tx) =>
      audit.log.WorkspaceSettingsUpdated({
        tx,
        target: WORKSPACE,
        changes: diff({ locale: 'en' }, { locale: 'de' }),
      }),
    en: 'Zoë changed the settings of the workspace Acme',
    de: 'Zoë hat die Einstellungen des Workspaces Acme geändert',
    fr: "Zoë a modifié les paramètres de l'espace de travail Acme",
  },
  'workspace.deleted': {
    write: (audit, tx) => audit.log.WorkspaceDeleted({ tx, target: WORKSPACE, metadata: {} }),
    en: 'Zoë deleted the workspace Acme',
    de: 'Zoë hat den Workspace Acme gelöscht',
    fr: "Zoë a supprimé l'espace de travail Acme",
  },
  'auth.user_created': {
    actor: { type: 'user', user: ADA },
    write: (audit, tx) =>
      audit.log.AuthUserCreated({ tx, affectedUser: ADA, metadata: { method: 'password' } }),
    en: 'An account was created for Ada',
    de: 'Für Ada wurde ein Konto erstellt',
    fr: 'Un compte a été créé pour Ada',
  },
  'auth.user_deleted': {
    write: (audit, tx) => audit.log.AuthUserDeleted({ tx, affectedUser: ADA }),
    en: 'Zoë deleted the account of Ada',
    de: 'Zoë hat das Konto von Ada gelöscht',
    fr: 'Zoë a supprimé le compte de Ada',
  },
  'auth.email_changed': {
    write: (audit, tx) =>
      audit.log.AuthEmailChanged({
        tx,
        affectedUser: ADA,
        changes: diff({ email: 'ada@old.example' }, { email: ADA.email }),
      }),
    en: 'Zoë changed the email of Ada',
    de: 'Zoë hat die E-Mail-Adresse von Ada geändert',
    fr: "Zoë a modifié l'adresse e-mail de Ada",
  },
  'auth.account_linked': {
    write: (audit, tx) =>
      audit.log.AuthAccountLinked({ tx, affectedUser: ADA, metadata: { provider: 'github' } }),
    en: 'Zoë linked github to the account of Ada',
    de: 'Zoë hat github mit dem Konto von Ada verknüpft',
    fr: 'Zoë a lié github au compte de Ada',
  },
  'auth.account_unlinked': {
    write: (audit, tx) =>
      audit.log.AuthAccountUnlinked({ tx, affectedUser: ADA, metadata: { provider: 'github' } }),
    en: 'Zoë unlinked github from the account of Ada',
    de: 'Zoë hat github vom Konto von Ada getrennt',
    fr: 'Zoë a délié github du compte de Ada',
  },
  'auth.mfa_backup_codes_regenerated': {
    write: (audit, tx) => audit.log.AuthMfaBackupCodesRegenerated({ tx, affectedUser: ADA }),
    en: 'Zoë made new backup codes for Ada',
    de: 'Zoë hat neue Backup-Codes für Ada erstellt',
    fr: 'Zoë a généré de nouveaux codes de secours pour Ada',
  },
  'auth.sso_disabled': {
    write: (audit, tx) => audit.log.AuthSsoDisabled({ tx, target: { id: 'sso_1', name: 'Okta' } }),
    en: 'Zoë turned off single sign-on with Okta',
    de: 'Zoë hat Single Sign-on über Okta deaktiviert',
    fr: "Zoë a désactivé l'authentification unique via Okta",
  },
  'auth.passkey_added': {
    write: (audit, tx) =>
      audit.log.AuthPasskeyAdded({
        tx,
        affectedUser: ADA,
        metadata: { passkeyId: 'pk_1', name: "Ada's phone" },
      }),
    en: 'Zoë added a passkey for Ada',
    de: 'Zoë hat einen Passkey für Ada hinzugefügt',
    fr: "Zoë a ajouté une clé d'accès pour Ada",
  },
  'auth.passkey_removed': {
    write: (audit, tx) =>
      audit.log.AuthPasskeyRemoved({ tx, affectedUser: ADA, metadata: { passkeyId: 'pk_1' } }),
    en: 'Zoë removed a passkey of Ada',
    de: 'Zoë hat einen Passkey von Ada entfernt',
    fr: "Zoë a supprimé une clé d'accès de Ada",
  },
  'auth.username_changed': {
    write: (audit, tx) =>
      audit.log.AuthUsernameChanged({
        tx,
        affectedUser: ADA,
        changes: diff({ username: 'ada' }, { username: 'ada_m' }),
      }),
    en: 'Zoë changed the username of Ada',
    de: 'Zoë hat den Benutzernamen von Ada geändert',
    fr: "Zoë a modifié le nom d'utilisateur de Ada",
  },
  'auth.phone_number_changed': {
    write: (audit, tx) =>
      audit.log.AuthPhoneNumberChanged({
        tx,
        affectedUser: ADA,
        changes: diff({ phoneNumber: '+15550100' }, { phoneNumber: '+15550199' }),
      }),
    en: 'Zoë changed the phone number of Ada',
    de: 'Zoë hat die Telefonnummer von Ada geändert',
    fr: 'Zoë a modifié le numéro de téléphone de Ada',
  },
  'member.invitation_rejected': {
    actor: { type: 'user', user: ADA },
    write: (audit, tx) => audit.log.MemberInvitationRejected({ tx, target: { id: 'inv_1' } }),
    en: 'Ada declined an invitation',
    de: 'Ada hat eine Einladung abgelehnt',
    fr: 'Ada a refusé une invitation',
  },
  'member.invitation_canceled': {
    write: (audit, tx) =>
      audit.log.MemberInvitationCanceled({
        tx,
        target: { id: 'inv_2' },
        metadata: { email: 'new@example.com' },
      }),
    en: 'Zoë canceled the invitation of new@example.com',
    de: 'Zoë hat die Einladung von new@example.com zurückgezogen',
    fr: "Zoë a annulé l'invitation de new@example.com",
  },
  'user.role_updated': {
    write: (audit, tx) =>
      audit.log.UserRoleUpdated({
        tx,
        affectedUser: ADA,
        changes: diff({ role: 'user' }, { role: 'admin' }),
      }),
    en: 'Zoë changed the role of Ada to admin',
    de: 'Zoë hat die Rolle von Ada auf admin geändert',
    fr: 'Zoë a changé le rôle de Ada en admin',
  },
  'user.banned': {
    write: (audit, tx) =>
      audit.log.UserBanned({
        tx,
        affectedUser: ADA,
        metadata: { reason: 'Spam', expiresAt: '2027-01-01T00:00:00.000Z' },
      }),
    en: 'Zoë banned Ada',
    de: 'Zoë hat Ada gesperrt',
    fr: 'Zoë a banni Ada',
  },
  'user.unbanned': {
    write: (audit, tx) => audit.log.UserUnbanned({ tx, affectedUser: ADA }),
    en: 'Zoë lifted the ban on Ada',
    de: 'Zoë hat die Sperre von Ada aufgehoben',
    fr: 'Zoë a levé le bannissement de Ada',
  },
  'team.created': {
    write: (audit, tx) => audit.log.TeamCreated({ tx, target: TEAM }),
    en: 'Zoë created the team Support',
    de: 'Zoë hat das Team Support erstellt',
    fr: "Zoë a créé l'équipe Support",
  },
  'team.updated': {
    write: (audit, tx) =>
      audit.log.TeamUpdated({
        tx,
        target: TEAM,
        changes: diff({ name: 'Help' }, { name: 'Support' }),
      }),
    en: 'Zoë changed the team Support',
    de: 'Zoë hat das Team Support geändert',
    fr: "Zoë a modifié l'équipe Support",
  },
  'team.deleted': {
    write: (audit, tx) => audit.log.TeamDeleted({ tx, target: TEAM }),
    en: 'Zoë deleted the team Support',
    de: 'Zoë hat das Team Support gelöscht',
    fr: "Zoë a supprimé l'équipe Support",
  },
  'team.member_added': {
    write: (audit, tx) => audit.log.TeamMemberAdded({ tx, target: TEAM, affectedUser: ADA }),
    en: 'Zoë added Ada to the team Support',
    de: 'Zoë hat Ada zum Team Support hinzugefügt',
    fr: "Zoë a ajouté Ada à l'équipe Support",
  },
  'team.member_removed': {
    write: (audit, tx) => audit.log.TeamMemberRemoved({ tx, target: TEAM, affectedUser: ADA }),
    en: 'Zoë removed Ada from the team Support',
    de: 'Zoë hat Ada aus dem Team Support entfernt',
    fr: "Zoë a retiré Ada de l'équipe Support",
  },
  'role.created': {
    write: (audit, tx) =>
      audit.log.RoleCreated({
        tx,
        target: ROLE,
        metadata: { permission: { project: ['read'] } },
      }),
    en: 'Zoë created the role auditor',
    de: 'Zoë hat die Rolle auditor erstellt',
    fr: 'Zoë a créé le rôle auditor',
  },
  'role.updated': {
    write: (audit, tx) =>
      audit.log.RoleUpdated({
        tx,
        target: ROLE,
        changes: diff(
          { permission: { project: ['read'] } },
          { permission: { project: ['read', 'update'] } },
        ),
      }),
    en: 'Zoë changed the role auditor',
    de: 'Zoë hat die Rolle auditor geändert',
    fr: 'Zoë a modifié le rôle auditor',
  },
  'role.deleted': {
    write: (audit, tx) => audit.log.RoleDeleted({ tx, target: ROLE }),
    en: 'Zoë deleted the role auditor',
    de: 'Zoë hat die Rolle auditor gelöscht',
    fr: 'Zoë a supprimé le rôle auditor',
  },
  'data.exported': {
    write: (audit) =>
      audit.log.DataExported({ metadata: { resource: 'invoices', format: 'csv', count: 12 } }),
    en: 'Zoë exported invoices as csv',
    de: 'Zoë hat invoices als csv exportiert',
    fr: 'Zoë a exporté invoices au format csv',
  },
  'data.imported': {
    write: (audit) => audit.log.DataImported({ metadata: { resource: 'contacts', count: 40 } }),
    en: 'Zoë imported contacts',
    de: 'Zoë hat contacts importiert',
    fr: 'Zoë a importé contacts',
  },
  'incident.acknowledged': {
    write: (audit) =>
      audit.log.IncidentAcknowledged({
        target: { id: 'inc_1', name: 'INC-1' },
        metadata: { severity: 'sev2' },
      }),
    en: 'Zoë acknowledged the incident INC-1',
    de: 'Zoë hat den Vorfall INC-1 bestätigt',
    fr: "Zoë a pris en charge l'incident INC-1",
  },
  'incident.resolved': {
    write: (audit) =>
      audit.log.IncidentResolved({
        target: { id: 'inc_1', name: 'INC-1' },
        metadata: { note: 'Rolled back the deploy' },
      }),
    en: 'Zoë resolved the incident INC-1',
    de: 'Zoë hat den Vorfall INC-1 behoben',
    fr: "Zoë a résolu l'incident INC-1",
  },
};

/** The smallest value a catalog schema accepts: optional fields left out. */
function smallest(schema: unknown): unknown {
  const s = schema as { type: string; entries?: Record<string, unknown>; options?: unknown[] };

  switch (s.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(s.entries!)
          .filter(([, entry]) => (entry as { type: string }).type !== 'optional')
          .map(([key, entry]) => [key, smallest(entry)]),
      );

    case 'string':
      return 'x';

    case 'number':
      return 1;

    case 'boolean':
      return false;

    case 'picklist':
      return s.options![0];

    case 'array':
      return [];

    case 'nullable':
      return null;

    case 'record':
      return {};

    default:
      throw new Error(`No smallest value for ${s.type}`);
  }
}

function setup() {
  const database = memoryAdapter();
  const batches: DeliveryBatch[] = [];
  const audit = createInstance(
    {
      database,
      events: EVENTS,
      keys: { kek: TEST_KEK },
      alerts: defaultAlerts({
        destination: {
          type: 'recorder',
          send: async (batch) => {
            batches.push(batch);
          },
        },
      }),
      authorize: ({ reader }) => {
        const masked =
          reader?.actor?.type === 'user' &&
          'user' in reader.actor &&
          reader.actor.user.id === MASKED_READER.id;

        if (masked) return { allow: true, pii: 'mask', sensitive: 'mask' };

        return { allow: true, pii: 'decrypt', sensitive: 'decrypt' };
      },
    },
    true,
  );

  function as<T>(actor: ActorInput, fn: () => Promise<T>): Promise<T> {
    return audit.context.run({ tenantId: TENANT, actor, origin: ORIGIN }, fn);
  }

  async function writeAll(): Promise<void> {
    for (const item of Object.values(CASES)) {
      await as(item.actor ?? ZOE_ACTOR, () => database.transaction((tx) => item.write(audit, tx)));
    }
  }

  async function read(reader: typeof ZOE, locale = 'en'): Promise<Map<string, AuditEntryView>> {
    const page = await as({ type: 'user', user: reader }, () =>
      audit.query({ locale, limit: 100 }),
    );

    return new Map(page.entries.map((entry) => [entry.action, entry]));
  }

  return { audit, database, batches, as, read, writeAll };
}

describe('the event catalog', () => {
  it('has a case for every event, and re-exports the built-in data events', () => {
    expect(
      Object.values(EVENTS)
        .map((event) => event.action)
        .sort(),
    ).toEqual([...Object.keys(CASES), 'data.erased', 'data.redacted'].sort());
    expect(data.DataErased).toBe(lifecycle.DataErased);
    expect(data.DataRedacted).toBe(lifecycle.DataRedacted);
    expect(() => defineEvent('data.erased', {})).toThrow(AuditConfigError);
  });

  it('writes every event, with exact descriptions in English, German and French', async () => {
    const t = setup();

    await t.writeAll();

    for (const locale of ['en', 'de', 'fr'] as const) {
      const entries = await t.read(ZOE, locale);

      for (const [action, item] of Object.entries(CASES)) {
        expect(toText(entries.get(action)!.description), `${action} in ${locale}`).toBe(
          item[locale],
        );
      }
    }
  });

  it('labels and describes every event in twelve languages, keeping every part', async () => {
    const t = setup();

    await t.writeAll();

    const english = await t.read(ZOE, 'en');
    function kinds(entry: AuditEntryView) {
      return entry.description.filter((part) => part.kind !== 'text').map((part) => part.kind);
    }

    for (const locale of LOCALES) {
      const entries = await t.read(ZOE, locale);

      for (const action of Object.keys(CASES)) {
        const entry = entries.get(action)!;
        const inEnglish = english.get(action)!;

        expect(entry.description, `${action} in ${locale}`).not.toContainEqual({
          kind: 'text',
          text: ` — ${action}`,
        });
        expect(kinds(entry).sort(), `${action} parts in ${locale}`).toEqual(
          kinds(inEnglish).sort(),
        );
      }
    }

    const internal = [
      ...lifecycle.LIFECYCLE_EVENTS,
      ...DELIVERY_EVENTS,
      ...COMPLIANCE_EVENTS,
      ...INTERNAL_EVENTS,
    ];
    const events = [...CATALOG, ...internal];

    for (const event of events) {
      expect(Object.keys(event.options.label).sort(), event.action).toEqual([...LOCALES].sort());
    }

    for (const event of CATALOG) {
      expect(Object.keys(event.options.describe).sort(), event.action).toEqual([...LOCALES].sort());
    }
  });

  it('never says "null" or "undefined" for a value left out, logged or denied', async () => {
    const t = setup();
    const writer = writerOf(t.audit);

    for (const event of CATALOG) {
      const { options } = event;
      const input = {
        ...(options.target === undefined ? {} : { target: { id: 'thing_1' } }),
        ...(options.affectedUser === 'required' ? { affectedUser: ADA } : {}),
        ...(options.metadata === undefined ? {} : { metadata: smallest(options.metadata) }),
      };

      const after = options.changes === undefined ? undefined : smallest(options.changes);
      const changes = after === undefined ? {} : { changes: { before: null, after } };

      await t.as(ZOE_ACTOR, async () => {
        await t.database.transaction((tx) =>
          writer.log(event, { tx, ...input, ...changes } as never),
        );
        await writer.deny(event, { ...input, reason: 'not_allowed' } as never);
      });
    }

    for (const locale of LOCALES) {
      const page = await t.as(ZOE_ACTOR, () => t.audit.query({ locale, limit: 1000 }));

      const actions = new Set(CATALOG.map((event) => event.action));
      const entries = page.entries.filter((entry) => actions.has(entry.action));

      expect(entries).toHaveLength(CATALOG.length * 2);

      if (locale === 'en') {
        const denied = entries.find(
          (entry) => entry.action === 'member.role_updated' && entry.changes === null,
        );

        expect(toText(denied!.description)).toBe('Denied: Zoë — Role changed — member thing_1');
      }

      const marks = entries
        .filter((entry) => entry.outcome === 'denied')
        .map((entry) => toText(entry.description.slice(0, 1)));

      expect(marks).toHaveLength(CATALOG.length);
      expect(new Set(marks).size, locale).toBe(1);
      expect(marks[0]).toBe(DENIED[locale]);

      for (const entry of entries) {
        expect(toText(entry.description), `${entry.action} in ${locale}`).not.toMatch(
          /\bnull\b|\bundefined\b/,
        );
      }
    }
  });

  it('finds a language whatever the case, and from its language alone', async () => {
    const t = setup();

    await t.writeAll();

    async function labelIn(locale: string) {
      return (await t.read(ZOE, locale)).get('member.role_updated')!.label;
    }

    expect(await labelIn('zh')).toBe(await labelIn('zh-CN'));
    expect(await labelIn('zh-cn')).toBe(await labelIn('zh-CN'));
    expect(await labelIn('pt')).toBe(await labelIn('pt-BR'));
    expect(await labelIn('constructor')).toBe(await labelIn('en'));
  });

  it('masks personal data, and never stores the API key', async () => {
    const t = setup();

    await t.writeAll();

    const masked = await t.read(MASKED_READER);
    const full = await t.read(ZOE);

    expect(masked.get('auth.login_failed')!.metadata.identifier).toEqual({ $redacted: 'pii' });
    expect(masked.get('auth.login_blocked')!.metadata.identifier).toEqual({ $redacted: 'pii' });
    // No affectedUser: the email is under the entry's own key, like a sensitive() value.
    expect(masked.get('member.invited')!.metadata.email).toEqual({ $redacted: 'sensitive' });
    expect(masked.get('member.role_updated')!.affectedUser!.email).toEqual({ $redacted: 'pii' });
    expect(masked.get('member.support_note_added')!.metadata.note).toEqual({
      $redacted: 'sensitive',
    });
    expect(masked.get('auth.email_changed')!.changes!.after!.email).toEqual({ $redacted: 'pii' });
    expect(masked.get('auth.passkey_added')!.metadata.name).toEqual({ $redacted: 'pii' });

    expect(masked.get('auth.passkey_renamed')!.changes!.before!.name).toEqual({ $redacted: 'pii' });
    expect(masked.get('auth.passkey_renamed')!.changes!.after!.name).toEqual({ $redacted: 'pii' });

    expect(masked.get('auth.username_changed')!.changes!.before!.username).toEqual({
      $redacted: 'pii',
    });
    expect(masked.get('auth.phone_number_changed')!.changes!.after!.phoneNumber).toEqual({
      $redacted: 'pii',
    });
    expect(masked.get('member.invitation_canceled')!.metadata.email).toEqual({
      $redacted: 'sensitive',
    });

    expect(masked.get('user.banned')!.metadata.reason).toEqual({ $redacted: 'sensitive' });
    expect(full.get('auth.email_changed')!.changes!.before!.email).toBe('ada@old.example');
    expect(toText(masked.get('auth.login_failed')!.description)).toBe('A login as hidden failed');
    expect(full.get('member.support_note_added')!.metadata.note).toBe('Asked for a refund');

    const token = full.get('api_key.created')!.metadata.token;

    expect(token).toMatchObject({ $secret: { mask: 'fingerprint' } });
    expect(JSON.stringify([...full.values()])).not.toContain('sk_live_0123456789abcdef');
  });

  it('keeps every distinct failed login, and only counts repeats past five', async () => {
    const t = setup();
    const anonymous: ActorInput = { type: 'anonymous' };

    for (let index = 0; index < 8; index++) {
      await t.as(anonymous, () =>
        t.audit.log.AuthLoginFailed({ metadata: { identifier: 'ada@example.com', reason: 'x' } }),
      );
    }

    await t.as(anonymous, () =>
      t.audit.log.AuthLoginFailed({ metadata: { identifier: 'bob@example.com', reason: 'x' } }),
    );

    const page = await t.as(ZOE_ACTOR, () =>
      t.audit.query({ filter: 'action:auth.login_failed', limit: 100 }),
    );

    expect(page.entries.map((entry) => entry.metadata.identifier).sort()).toEqual([
      ...Array.from({ length: 5 }, () => 'ada@example.com'),
      'bob@example.com',
    ]);
  });

  it('fits the default alert rules', async () => {
    const t = setup();

    // The first run only marks where each rule starts.
    await t.audit.deliver();
    await t.writeAll();
    // A role change that is not to admin, and scopes that shrink, alert on nothing.
    await t.as(ZOE_ACTOR, () =>
      t.database.transaction(async (tx) => {
        await t.audit.log.MemberRoleUpdated({
          tx,
          target: MEMBER,
          affectedUser: ADA,
          changes: diff({ role: 'admin' }, { role: 'viewer' }),
        });
        await t.audit.log.ApiKeyScopesUpdated({
          tx,
          target: KEY,
          changes: diff({ scopes: ['read', 'write'] }, { scopes: ['read'] }),
        });
      }),
    );
    await t.audit.seal();
    // A tenant new to a rule starts on the next run.
    await t.audit.deliver();
    await t.audit.deliver();

    const fired = Object.fromEntries(
      t.batches.map((batch) => [batch.streamId, batch.entries.map((entry) => entry.action)]),
    );

    expect(fired).toEqual({
      'alert:admin-granted': ['member.role_updated', 'user.role_updated'],
      'alert:mfa-disabled': ['auth.mfa_disabled'],
      'alert:api-key-scope-widened': ['api_key.scopes_updated'],
      'alert:impersonation-used': ['impersonation.started', 'impersonation.ended'],
    });
  });
});
