import { definePack } from '~/compliance/check.ts';
import type { CompliancePack } from '~/compliance/types.ts';

/**
 * GDPR (Regulation (EU) 2016/679): the mechanisms an audit log gives evidence for, for the
 * rights of access and erasure, records of processing, and security of processing.
 * Paraphrased, not quoted.
 */
export const gdpr: CompliancePack = definePack({
  id: 'gdpr',
  name: 'GDPR',
  version: '1.0.0',
  source: {
    title: 'Regulation (EU) 2016/679 (General Data Protection Regulation)',
    url: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj',
    note: 'The articles are paraphrased, not quoted, in the same style as the other packs. This pack lists evidence an audit log can give; it does not make processing lawful, and it is not legal advice.',
  },
  controls: [
    {
      id: 'Art. 15',
      title: 'Right of access',
      asks: 'A person can get a copy of the personal data held about them, and information about how it is used.',
      events: ['audit_log.subject_exported'],
      evidence: [
        {
          question: 'Every export of a person’s entries for an access request',
          filter: 'action:audit_log.subject_exported',
        },
      ],
      limits: [
        'The export covers the audit log only; personal data in the rest of the application needs its own answer.',
        'The log shows when an export was made, not when the request came in: the one-month deadline is tracked elsewhere.',
      ],
    },
    {
      id: 'Art. 17',
      title: 'Right to erasure',
      asks: 'Personal data is erased without undue delay when a person asks and a reason in the article applies.',
      events: ['data.erased', 'data.redacted'],
      evidence: [
        { question: 'Every person erased', filter: 'action:data.erased' },
        { question: 'Every entry redacted', filter: 'action:data.redacted' },
      ],
      limits: [
        'An erasure destroys the person’s keys in the log; signed erasure certificates prove it. Data in backups and other systems needs its own process.',
        'A legal hold can stop an erasure on purpose: list holds with `holds()`.',
      ],
    },
    {
      id: 'Art. 30',
      title: 'Records of processing activities',
      asks: 'The organisation keeps a written record of its processing: purposes, kinds of data and people, recipients, transfers and time limits.',
      events: ['data.exported', 'data.imported'],
      evidence: [
        {
          question: 'Every bulk move of data in or out',
          filter: 'action:data.exported action:data.imported outcome:allowed',
        },
      ],
      limits: [
        'The record this article asks for is a register the organisation writes. An audit log is not that register; it can only show some processing as it happened.',
      ],
    },
    {
      id: 'Art. 32',
      title: 'Security of processing',
      asks: 'Technical and organisational measures give security that fits the risk, including a way to test them regularly.',
      events: [
        'auth.login_failed',
        'auth.mfa_disabled',
        'member.role_updated',
        'impersonation.started',
      ],
      evidence: [
        { question: 'Every access that was refused', filter: 'outcome:denied' },
        { question: 'Every role change', filter: 'action:member.role_updated outcome:allowed' },
        { question: 'Every time support acted as a customer', filter: 'actor_type:impersonation' },
        {
          question: 'Every time MFA was turned off',
          filter: 'action:auth.mfa_disabled outcome:allowed',
        },
      ],
      limits: [
        'Encryption, pseudonymisation and resilience are measures in the system itself; the log shows access to it, and its own integrity through `verify()`.',
      ],
    },
  ],
});
