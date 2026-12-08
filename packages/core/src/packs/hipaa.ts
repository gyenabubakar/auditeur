import { definePack } from '~/compliance/check.ts';
import type { CompliancePack } from '~/compliance/types.ts';
import { COALESCED, ONLY_LOGGED, READS_GROUPED } from './limits.ts';

/**
 * HIPAA Security Rule (45 CFR Part 164, Subpart C): the audit, access and authentication
 * standards an application audit log gives evidence for. Paraphrased, not quoted. Questions
 * about changes count only those that went through (`outcome:allowed`).
 */
export const hipaa: CompliancePack = definePack({
  id: 'hipaa',
  name: 'HIPAA Security Rule',
  version: '1.0.0',
  source: {
    title:
      '45 CFR Part 164, Subpart C (Security Standards for the Protection of Electronic Protected Health Information)',
    url: 'https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164/subpart-C',
    note: 'The standards are paraphrased, not quoted, in the same style as the other packs. This pack lists evidence an audit log can give; it does not make a system compliant, and it is not legal advice.',
  },
  // §164.316(b)(2)(i) keeps required documentation for six years. Whether audit logs fall under
  // it is debated; six years is the safe reading.
  retention: { minimum: '6y' },
  controls: [
    {
      id: '164.312(b)',
      title: 'Audit controls',
      asks: 'The system keeps a record of what happens in it where health information is held, and that record can be looked at.',
      events: ['audit_log.viewed', 'audit_log.exported'],
      evidence: [
        { question: 'Every reading session of the audit log', filter: 'action:audit_log.viewed' },
        { question: 'Every export of the audit log', filter: 'action:audit_log.exported' },
      ],
      limits: [
        'Reads of health records are evidence only if the app logs them: define access events (with `access: true`) for every screen and API that shows them, and add their actions here in your own copy of the pack.',
        READS_GROUPED,
        ONLY_LOGGED,
      ],
    },
    {
      id: '164.312(a)(1)',
      title: 'Access control',
      asks: 'Only the people and programs that were given access can reach electronic health information.',
      events: ['member.role_updated', 'member.removed', 'impersonation.started'],
      evidence: [
        { question: 'Every access that was refused', filter: 'outcome:denied' },
        {
          question: 'Every change to who may access what',
          filter: 'action:member.role_updated action:member.removed outcome:allowed',
        },
        { question: 'Every time support acted as a customer', filter: 'actor_type:impersonation' },
      ],
      limits: [
        'Unique user ids, automatic logoff and encryption are set up in the app; the log can only show their effects.',
        ONLY_LOGGED,
      ],
    },
    {
      id: '164.312(d)',
      title: 'Person or entity authentication',
      asks: 'A person or program asking for access is checked to be who they say they are.',
      events: [
        'auth.login_succeeded',
        'auth.login_failed',
        'auth.mfa_enabled',
        'auth.mfa_disabled',
      ],
      evidence: [
        {
          question: 'Every sign-in, failed or not',
          filter: 'action:auth.login_succeeded action:auth.login_failed',
        },
        {
          question: 'Every time MFA was turned on or off',
          filter: 'action:auth.mfa_enabled action:auth.mfa_disabled outcome:allowed',
        },
      ],
      limits: ['The log shows sign-ins, not how strong each method is.', COALESCED, ONLY_LOGGED],
    },
    {
      id: '164.308(a)(1)(ii)(D)',
      title: 'Information system activity review',
      asks: 'Someone looks at the records of what happened in the system, such as audit logs and incident records, on a regular schedule.',
      events: ['audit_log.viewed', 'audit_log.exported', 'incident.acknowledged'],
      evidence: [
        {
          question: 'Every reading session or export of the audit log',
          filter: 'action:audit_log.viewed action:audit_log.exported',
        },
        {
          question: 'Every security event someone took on',
          filter: 'action:incident.acknowledged',
        },
      ],
      limits: [
        'Reading the log is not the same as reviewing it: a written review procedure and its results are kept outside the log.',
        READS_GROUPED,
      ],
    },
    {
      id: '164.308(a)(3)(ii)(C)',
      title: 'Termination procedures',
      asks: 'Access ends when a person’s work ends or they no longer need it.',
      events: ['member.removed', 'auth.sessions_revoked', 'api_key.revoked'],
      evidence: [
        {
          question: 'Every removal of access',
          filter:
            'action:member.removed action:auth.sessions_revoked action:api_key.revoked outcome:allowed',
        },
      ],
      limits: [
        'The log cannot show that access ended on time, because it does not know when someone left.',
        ONLY_LOGGED,
      ],
    },
    {
      id: '164.308(a)(4)(ii)(C)',
      title: 'Access establishment and modification',
      asks: 'A person’s access is set up, written down, reviewed and changed following policy.',
      events: ['member.invited', 'member.joined', 'member.role_updated'],
      evidence: [
        {
          question: 'Every access given or changed',
          filter:
            'action:member.invited action:member.joined action:member.role_updated outcome:allowed',
        },
      ],
      limits: ['Approval before access was given shows only if the app logs it.', ONLY_LOGGED],
    },
    {
      id: '164.308(a)(5)(ii)(C)',
      title: 'Log-in monitoring',
      asks: 'Sign-in attempts are watched, and failures are reported.',
      events: ['auth.login_failed', 'auth.login_blocked'],
      evidence: [
        {
          question: 'Every failed or blocked sign-in',
          filter: 'action:auth.login_failed action:auth.login_blocked',
        },
      ],
      limits: [COALESCED, ONLY_LOGGED],
    },
    {
      id: '164.308(a)(6)(ii)',
      title: 'Response and reporting',
      asks: 'Security incidents are found, responded to, limited and written down.',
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
