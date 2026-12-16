import { defineInternalEvent } from '~/events/index.ts';
import { ANY_METADATA } from '~/query/internal-events.ts';

/** Someone generated evidence for a control: what they asked, and how many entries answered. */
export const AuditLogEvidenceGenerated = defineInternalEvent('audit_log.evidence_generated', {
  label: {
    en: 'Evidence generated',
    de: 'Nachweis erstellt',
    fr: 'Preuve générée',
    es: 'Evidencia generada',
    'pt-BR': 'Evidência gerada',
    ja: '証跡の生成',
    'zh-CN': '证据已生成',
    it: 'Evidenza generata',
    nl: 'Bewijs gegenereerd',
    ko: '증빙 생성됨',
    ar: 'تم إنشاء الأدلة',
    he: 'ראיות נוצרו',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

export const COMPLIANCE_EVENTS = [AuditLogEvidenceGenerated];
