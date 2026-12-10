import * as v from 'valibot';
import { defineInternalEvent } from '~/events/index.ts';

/** Accepts any metadata: auditeur builds it itself. */
export const ANY_METADATA = v.unknown();

/** Someone read the log. One entry per reader and filter per 10 minutes, however many pages. */
export const AuditLogViewed = defineInternalEvent('audit_log.viewed', {
  label: {
    en: 'Audit log viewed',
    de: 'Audit-Log angesehen',
    fr: "Journal d'audit consulté",
    es: 'Registro de auditoría consultado',
    'pt-BR': 'Log de auditoria visualizado',
    ja: '監査ログの閲覧',
    'zh-CN': '审计日志已查看',
    it: 'Log di audit consultato',
    nl: 'Auditlog bekeken',
    ko: '감사 로그 조회됨',
    ar: 'تم عرض سجل التدقيق',
    he: 'יומן ביקורת נצפה',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

/** Someone exported entries from the log. */
export const AuditLogExported = defineInternalEvent('audit_log.exported', {
  label: {
    en: 'Audit log exported',
    de: 'Audit-Log exportiert',
    fr: "Journal d'audit exporté",
    es: 'Registro de auditoría exportado',
    'pt-BR': 'Log de auditoria exportado',
    ja: '監査ログのエクスポート',
    'zh-CN': '审计日志已导出',
    it: 'Log di audit esportato',
    nl: 'Auditlog geëxporteerd',
    ko: '감사 로그 내보냄',
    ar: 'تم تصدير سجل التدقيق',
    he: 'יומן ביקורת יוצא',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

export const INTERNAL_EVENTS = [AuditLogViewed, AuditLogExported];
