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
          translations: {
            de: 'Jeder Export der Einträge einer Person für eine Auskunftsanfrage',
            fr: 'Chaque export des entrées d’une personne pour une demande d’accès',
            es: 'Cada exportación de los registros de una persona para una solicitud de acceso',
            'pt-BR': 'Cada exportação dos registros de uma pessoa para uma solicitação de acesso',
            it: 'Ogni esportazione delle voci di una persona per una richiesta di accesso',
            nl: 'Elke export van de vermeldingen van een persoon voor een inzageverzoek',
            ja: 'アクセス請求に対する、個人のエントリのエクスポートすべて',
            'zh-CN': '针对访问请求导出某人条目的每一次操作',
            ko: '열람 요청에 따른 개인 항목 내보내기 전체',
            ar: 'كل عملية تصدير لسجلات شخص ما استجابة لطلب الوصول',
            he: 'כל ייצוא של רשומות של אדם בעקבות בקשת עיון',
          },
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
        {
          question: 'Every person erased',
          translations: {
            de: 'Jede gelöschte Person',
            fr: 'Chaque personne effacée',
            es: 'Cada persona eliminada',
            'pt-BR': 'Cada pessoa apagada',
            it: 'Ogni persona cancellata',
            nl: 'Elke gewiste persoon',
            ja: '消去された個人すべて',
            'zh-CN': '每一位被删除的人员',
            ko: '삭제된 개인 전체',
            ar: 'كل شخص تم محو بياناته',
            he: 'כל אדם שנמחק',
          },
          filter: 'action:data.erased',
        },
        {
          question: 'Every entry redacted',
          translations: {
            de: 'Jeder geschwärzte Eintrag',
            fr: 'Chaque entrée expurgée',
            es: 'Cada registro censurado',
            'pt-BR': 'Cada registro ocultado',
            it: 'Ogni voce oscurata',
            nl: 'Elke geredigeerde vermelding',
            ja: '墨消しされたエントリすべて',
            'zh-CN': '每一条被编辑隐去的条目',
            ko: '가려진 항목 전체',
            ar: 'كل سجل تم حجب بياناته',
            he: 'כל רשומה שהוסתרה',
          },
          filter: 'action:data.redacted',
        },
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
          translations: {
            de: 'Jede Massenübertragung von Daten hinein oder heraus',
            fr: 'Chaque transfert massif de données entrant ou sortant',
            es: 'Cada movimiento masivo de datos de entrada o salida',
            'pt-BR': 'Cada movimentação em massa de dados, de entrada ou saída',
            it: 'Ogni spostamento massivo di dati in entrata o in uscita',
            nl: 'Elke bulkverplaatsing van gegevens naar binnen of buiten',
            ja: 'データの一括取り込み・持ち出しすべて',
            'zh-CN': '每一次数据批量导入或导出',
            ko: '데이터 일괄 반입·반출 전체',
            ar: 'كل نقل مجمّع للبيانات إلى الداخل أو الخارج',
            he: 'כל העברה המונית של נתונים פנימה או החוצה',
          },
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
        'auth.sso_disabled',
        'member.role_updated',
        'impersonation.started',
      ],
      evidence: [
        {
          question: 'Every access that was refused',
          translations: {
            de: 'Jeder verweigerte Zugriff',
            fr: 'Chaque accès refusé',
            es: 'Cada acceso denegado',
            'pt-BR': 'Cada acesso negado',
            it: 'Ogni accesso negato',
            nl: 'Elke geweigerde toegang',
            ja: '拒否されたアクセスすべて',
            'zh-CN': '每一次被拒绝的访问',
            ko: '거부된 접근 전체',
            ar: 'كل وصول تم رفضه',
            he: 'כל גישה שנדחתה',
          },
          filter: 'outcome:denied',
        },
        {
          question: 'Every role change',
          translations: {
            de: 'Jede Rollenänderung',
            fr: 'Chaque changement de rôle',
            es: 'Cada cambio de rol',
            'pt-BR': 'Cada mudança de função',
            it: 'Ogni cambio di ruolo',
            nl: 'Elke rolwijziging',
            ja: 'ロール変更すべて',
            'zh-CN': '每一次角色变更',
            ko: '역할 변경 전체',
            ar: 'كل تغيير في الدور',
            he: 'כל שינוי תפקיד',
          },
          filter: 'action:member.role_updated outcome:allowed',
        },
        {
          question: 'Every time support acted as a customer',
          translations: {
            de: 'Jedes Mal, wenn der Support als Kunde gehandelt hat',
            fr: 'Chaque fois que le support a agi en tant que client',
            es: 'Cada vez que el soporte actuó como un cliente',
            'pt-BR': 'Cada vez que o suporte agiu como um cliente',
            it: 'Ogni volta che il supporto ha agito come un cliente',
            nl: 'Elke keer dat support als klant handelde',
            ja: 'サポートが顧客として操作したすべての場合',
            'zh-CN': '每一次支持人员以客户身份操作',
            ko: '지원팀이 고객으로서 작업한 모든 경우',
            ar: 'كل مرة تصرّف فيها فريق الدعم نيابةً عن عميل',
            he: 'כל פעם שהתמיכה פעלה בשם לקוח',
          },
          filter: 'actor_type:impersonation',
        },
        {
          question: 'Every time MFA or SSO was turned off',
          translations: {
            de: 'Jedes Mal, wenn MFA oder SSO deaktiviert wurde',
            fr: 'Chaque fois que la MFA ou le SSO a été désactivé',
            es: 'Cada vez que se desactivó la MFA o el SSO',
            'pt-BR': 'Cada vez que a MFA ou o SSO foi desativado',
            it: "Ogni volta che la MFA o l'SSO è stato disattivato",
            nl: 'Elke keer dat MFA of SSO werd uitgeschakeld',
            ja: 'MFAまたはSSOが無効化されたすべての場合',
            'zh-CN': '每一次 MFA 或 SSO 被关闭',
            ko: 'MFA 또는 SSO가 비활성화된 모든 경우',
            ar: 'كل مرة تم فيها إيقاف المصادقة متعددة العوامل أو SSO',
            he: 'כל פעם שאימות רב-שלבי או SSO כובו',
          },
          filter: 'action:auth.mfa_disabled action:auth.sso_disabled outcome:allowed',
        },
      ],
      limits: [
        'Encryption, pseudonymisation and resilience are measures in the system itself; the log shows access to it, and its own integrity through `verify()`.',
      ],
    },
  ],
});
