import { definePack } from '~/compliance/check.ts';
import type { CompliancePack } from '~/compliance/types.ts';
import { COALESCED, ONLY_LOGGED } from './limits.ts';

/**
 * SOC 2 (Trust Services Criteria), the logical access and system operations criteria: CC6.1 to
 * CC6.7 and CC7.1 to CC7.4. The criteria are paraphrased, never quoted. Questions about changes
 * count only those that went through (`outcome:allowed`); refused ones have their own questions.
 */
export const soc2: CompliancePack = definePack({
  id: 'soc2',
  name: 'SOC 2 (Trust Services Criteria)',
  version: '1.0.0',
  source: {
    title:
      'AICPA Trust Services Criteria for Security, Availability, Processing Integrity, Confidentiality, and Privacy (2017, points of focus revised 2022)',
    note: 'The criteria are paraphrased, not quoted: the AICPA owns their text. This pack lists evidence an audit log can give; it does not make a system compliant, and it is not legal advice.',
  },
  retention: { minimum: '1y' },
  alerts: ['admin-granted', 'mfa-disabled', 'api-key-scope-widened', 'impersonation-used'],
  controls: [
    {
      id: 'CC6.1',
      title: 'Logical access security',
      asks: 'Access to systems and data is protected by logical access controls, such as sign-in with strong authentication.',
      events: [
        'auth.login_succeeded',
        'auth.login_failed',
        'auth.login_blocked',
        'auth.mfa_enabled',
        'auth.mfa_disabled',
        'auth.sso_enabled',
        'auth.password_changed',
      ],
      evidence: [
        {
          question: 'Every failed or blocked sign-in in the period',
          filter: 'action:auth.login_failed action:auth.login_blocked',
        },
        {
          question: 'Every change to how people sign in: MFA, SSO and passwords',
          filter:
            'action:auth.mfa_enabled action:auth.mfa_disabled action:auth.sso_enabled action:auth.password_changed outcome:allowed',
        },
      ],
      limits: [
        'The log shows sign-in events, not how the access controls are configured or tested.',
        COALESCED,
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC6.2',
      title: 'Giving and removing access',
      asks: 'New users are registered and approved before they get access, and access is removed when it is no longer needed.',
      events: [
        'member.invited',
        'member.joined',
        'member.removed',
        'api_key.created',
        'api_key.revoked',
        'auth.sessions_revoked',
      ],
      evidence: [
        {
          question: 'Every person or key given access in the period',
          filter:
            'action:member.invited action:member.joined action:api_key.created outcome:allowed',
        },
        {
          question: 'Every removal of access in the period',
          filter:
            'action:member.removed action:api_key.revoked action:auth.sessions_revoked outcome:allowed',
        },
      ],
      limits: [
        'The log shows that access was given or removed, and by whom; it does not show that someone approved it beforehand, unless the app logs that approval.',
        'It cannot show that access was removed on time when a person left, because it does not know when they left.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC6.3',
      title: 'Least privilege, and every change to it',
      asks: 'Access is given, changed and removed based on roles and least privilege, and each change is authorized.',
      events: ['member.role_updated', 'api_key.scopes_updated', 'workspace.owner_transferred'],
      evidence: [
        {
          question: 'Every privilege change in the period',
          filter:
            'action:member.role_updated action:api_key.scopes_updated action:workspace.owner_transferred outcome:allowed',
        },
        {
          question: 'Privilege changes that were refused',
          filter: 'action:member.role_updated action:api_key.scopes_updated outcome:denied',
        },
      ],
      limits: [
        'The log shows each change and who made it; whether a role was right for the person is a judgement it cannot make.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC6.4',
      title: 'Physical access',
      asks: 'Physical access to facilities and hardware is restricted to authorized people.',
      events: [],
      evidence: [],
      limits: [
        'Physical access is outside the application: an application audit log holds no evidence for it. Use the data centre or cloud provider’s own reports.',
      ],
    },
    {
      id: 'CC6.5',
      title: 'Disposing of physical assets',
      asks: 'Before hardware and media that held data are disposed of, the data on them can no longer be read or recovered.',
      events: [],
      evidence: [],
      limits: [
        'Disposing of hardware and media is outside the application: an application audit log holds no evidence for it. Use the data centre or cloud provider’s own reports.',
        'Erasure, redaction and purge entries (`data.erased`, `data.redacted`, `audit_log.purged`) are evidence for removing data, which the confidentiality criteria cover; this pack does not map them here.',
      ],
    },
    {
      id: 'CC6.6',
      title: 'Access from outside the system',
      asks: 'Access from outside the system boundary is restricted, and attempts that are not allowed are stopped.',
      events: ['api_key.used_denied', 'auth.login_blocked'],
      evidence: [
        {
          question: 'Calls and sign-ins that were refused',
          filter: 'action:api_key.used_denied action:auth.login_blocked',
        },
        { question: 'Everything refused in the period', filter: 'outcome:denied' },
      ],
      limits: [
        'Network controls such as firewalls and rate limits log elsewhere; this log shows only what reached the application.',
        COALESCED,
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC6.7',
      title: 'Moving data out',
      asks: 'Only allowed people and processes can take data out of the system, and it is protected while it moves.',
      events: ['data.exported', 'audit_log.exported', 'audit_log.subject_exported'],
      evidence: [
        {
          question: 'Every export of data or of the audit log',
          filter:
            'action:data.exported action:audit_log.exported action:audit_log.subject_exported outcome:allowed',
        },
        {
          question: 'Exports that were refused',
          filter: 'action:data.exported action:audit_log.exported outcome:denied',
        },
      ],
      limits: [
        'The log shows exports through the application; it cannot show data copied out another way, or that it was encrypted in transit.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC7.1',
      title: 'Watching for risky configuration changes',
      asks: 'Changes to configuration that could weaken security are detected and monitored.',
      events: ['workspace.settings_updated', 'auth.mfa_disabled', 'auth.sso_enabled'],
      evidence: [
        {
          question: 'Every security setting change in the period',
          filter:
            'action:workspace.settings_updated action:auth.mfa_disabled action:auth.sso_enabled outcome:allowed',
        },
      ],
      limits: [
        'Only settings changed through the application. Infrastructure and code changes are logged by other systems.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC7.2',
      title: 'Watching for unusual activity',
      asks: 'System components are monitored for unusual activity that may be an attack, a mistake or a fault, and that activity is looked at.',
      events: ['auth.login_failed', 'impersonation.started'],
      evidence: [
        { question: 'Failed sign-ins in the period', filter: 'action:auth.login_failed' },
        { question: 'Every time support acted as a customer', filter: 'actor_type:impersonation' },
      ],
      limits: [
        'The alert rules this pack expects send matching entries as they are sealed; the log shows the activity, not that someone looked at each alert.',
        COALESCED,
        ONLY_LOGGED,
      ],
    },
    {
      id: 'CC7.3',
      title: 'Deciding what is an incident',
      asks: 'Security events are looked at to decide whether they are incidents.',
      events: ['incident.acknowledged'],
      evidence: [
        {
          question: 'Every security event someone took on',
          filter: 'action:incident.acknowledged',
        },
      ],
      limits: [
        'The log holds what people record in the application; a review done elsewhere (a ticket system, a call) is not in it.',
      ],
    },
    {
      id: 'CC7.4',
      title: 'Responding to incidents',
      asks: 'Incidents are responded to with a defined process: contained, fixed and communicated.',
      events: ['incident.resolved', 'auth.sessions_revoked', 'api_key.revoked'],
      evidence: [
        { question: 'Every incident closed in the period', filter: 'action:incident.resolved' },
        {
          question: 'Sessions and keys revoked in the period',
          filter: 'action:auth.sessions_revoked action:api_key.revoked outcome:allowed',
        },
      ],
      limits: [
        'The log shows the actions taken in the application, not the whole response, nor whether it followed the written plan.',
      ],
    },
  ],
});
