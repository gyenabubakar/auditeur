import { definePack } from '~/compliance/check.ts';
import type { CompliancePack } from '~/compliance/types.ts';
import { COALESCED, ONLY_LOGGED, READS_GROUPED } from './limits.ts';

/**
 * ISO/IEC 27001:2022 Annex A, the access control, authentication, logging and incident
 * controls an application audit log gives evidence for. The controls are paraphrased, never
 * quoted. The 2013 edition numbered them differently.
 */
export const iso27001: CompliancePack = definePack({
  id: 'iso27001',
  name: 'ISO/IEC 27001:2022 Annex A',
  version: '1.0.0',
  source: {
    title: 'ISO/IEC 27001:2022, Annex A (information security controls reference)',
    note: 'The controls are paraphrased, not quoted: ISO owns their text. This pack lists evidence an audit log can give; it does not make a system compliant or certified, and it is not legal advice.',
  },
  controls: [
    {
      id: 'A.5.15',
      title: 'Access control',
      asks: 'Rules for physical and logical access to information are set and enforced, based on business and security needs.',
      events: ['member.role_updated', 'api_key.scopes_updated'],
      evidence: [
        { question: 'Every access that was refused', filter: 'outcome:denied' },
        {
          question: 'Every change to what a person or key may do',
          filter: 'action:member.role_updated action:api_key.scopes_updated outcome:allowed',
        },
      ],
      limits: [
        'The log shows the rules being applied, not the written access control policy.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.5.16',
      title: 'Identity management',
      asks: 'Identities are managed over their whole life: created, used and removed.',
      events: ['member.invited', 'member.joined', 'member.removed'],
      evidence: [
        {
          question: 'Every identity added or removed',
          filter:
            'action:member.invited action:member.joined action:member.removed outcome:allowed',
        },
      ],
      limits: [
        'Identities kept in another system, such as a company directory, log there.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.5.17',
      title: 'Authentication information',
      asks: 'Passwords, keys and other secrets are given out and managed in a controlled way.',
      events: ['auth.password_changed', 'api_key.created', 'api_key.revoked'],
      evidence: [
        {
          question: 'Every password change and every key made or revoked',
          filter:
            'action:auth.password_changed action:api_key.created action:api_key.revoked outcome:allowed',
        },
      ],
      limits: [
        'The log never holds the secrets themselves. It cannot show how strong a password is.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.5.18',
      title: 'Access rights',
      asks: 'Access rights are given, reviewed, changed and removed following the access policy.',
      events: ['member.role_updated', 'member.removed', 'workspace.owner_transferred'],
      evidence: [
        {
          question: 'Every change to access rights',
          filter:
            'action:member.role_updated action:member.removed action:workspace.owner_transferred outcome:allowed',
        },
      ],
      limits: [
        'Periodic reviews of access rights happen outside the log, unless the app records them.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.8.2',
      title: 'Privileged access rights',
      asks: 'Giving and using privileged access is limited and managed.',
      events: ['member.role_updated', 'impersonation.started', 'impersonation.ended'],
      evidence: [
        { question: 'Every role change', filter: 'action:member.role_updated outcome:allowed' },
        { question: 'Every time support acted as a customer', filter: 'actor_type:impersonation' },
      ],
      limits: [
        'Which roles count as privileged is the app’s own choice; the log records every role change, not only privileged ones.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.8.5',
      title: 'Secure authentication',
      asks: 'Sign-in is secure, and fits how sensitive the access is.',
      events: [
        'auth.login_succeeded',
        'auth.login_failed',
        'auth.login_blocked',
        'auth.mfa_enabled',
        'auth.mfa_disabled',
      ],
      evidence: [
        {
          question: 'Every failed or blocked sign-in',
          filter: 'action:auth.login_failed action:auth.login_blocked',
        },
        {
          question: 'Every time MFA was turned on or off',
          filter: 'action:auth.mfa_enabled action:auth.mfa_disabled outcome:allowed',
        },
      ],
      limits: [
        'The log shows sign-in events, not the strength of the methods used.',
        COALESCED,
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.8.10',
      title: 'Information deletion',
      asks: 'Information is deleted when it is no longer needed.',
      events: ['data.erased', 'data.redacted', 'audit_log.purged'],
      evidence: [
        {
          question: 'Every erasure, redaction and purge',
          filter: 'action:data.erased action:data.redacted action:audit_log.purged',
        },
      ],
      limits: [
        'Backups and copies in other systems are not covered by these entries.',
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.8.15',
      title: 'Logging',
      asks: 'Logs of activities, exceptions, faults and other events are made, kept, protected and analysed.',
      events: ['audit_log.viewed', 'audit_log.exported'],
      evidence: [
        {
          question: 'Every read and export of the audit log itself',
          filter: 'action:audit_log.viewed action:audit_log.exported',
        },
      ],
      limits: [
        'The chain and signed checkpoints show the log was not changed: run `verify()` and include its report.',
        READS_GROUPED,
        'Logs from servers, networks and other tools are outside this log.',
      ],
    },
    {
      id: 'A.8.16',
      title: 'Monitoring activities',
      asks: 'Networks, systems and applications are watched for unusual behaviour, and action is taken.',
      events: ['auth.login_failed', 'impersonation.started'],
      evidence: [
        { question: 'Failed sign-ins', filter: 'action:auth.login_failed' },
        { question: 'Everything refused', filter: 'outcome:denied' },
      ],
      limits: [
        'The log gives the activity to watch; whether someone watched it shows only in alert and incident records.',
        COALESCED,
        ONLY_LOGGED,
      ],
    },
    {
      id: 'A.5.26',
      title: 'Response to information security incidents',
      asks: 'Incidents are responded to following documented procedures.',
      events: ['incident.acknowledged', 'incident.resolved'],
      evidence: [
        {
          question: 'Every incident taken on and closed',
          filter: 'action:incident.acknowledged action:incident.resolved',
        },
      ],
      limits: ['Steps taken outside the application are not in the log.'],
    },
  ],
});
