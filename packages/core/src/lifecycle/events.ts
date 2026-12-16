import { defineInternalEvent, sensitive } from '~/events/index.ts';
import { ANY_METADATA } from '~/query/internal-events.ts';

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
const REASON = { 'metadata.reason': sensitive() };

export const AuditLogHoldPlaced = defineInternalEvent('audit_log.hold_placed', {
  label: {
    en: 'Legal hold placed',
    de: 'Legal Hold gesetzt',
    fr: 'Gel légal appliqué',
    es: 'Retención legal aplicada',
    'pt-BR': 'Retenção legal aplicada',
    ja: '法的保全の適用',
    'zh-CN': '已设置法律保留',
    it: 'Blocco legale applicato',
    nl: 'Juridische bewaring ingesteld',
    ko: '법적 보존 적용됨',
    ar: 'تم تطبيق الحجز القانوني',
    he: 'הקפאה משפטית הופעלה',
  },
  standalone: true,
  metadata: ANY_METADATA,
  privacy: REASON,
});

export const AuditLogHoldReleased = defineInternalEvent('audit_log.hold_released', {
  label: {
    en: 'Legal hold released',
    de: 'Legal Hold aufgehoben',
    fr: 'Gel légal levé',
    es: 'Retención legal liberada',
    'pt-BR': 'Retenção legal liberada',
    ja: '法的保全の解除',
    'zh-CN': '已解除法律保留',
    it: 'Blocco legale rimosso',
    nl: 'Juridische bewaring opgeheven',
    ko: '법적 보존 해제됨',
    ar: 'تم رفع الحجز القانوني',
    he: 'הקפאה משפטית הוסרה',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

/** Someone's personal data was erased. It keeps their id only: never what was erased. */
export const DataErased = defineInternalEvent('data.erased', {
  label: {
    en: 'Data erased',
    de: 'Daten gelöscht',
    fr: 'Données effacées',
    es: 'Datos borrados',
    'pt-BR': 'Dados apagados',
    ja: 'データ消去',
    'zh-CN': '数据已擦除',
    it: 'Dati cancellati',
    nl: 'Gegevens gewist',
    ko: '데이터 완전 삭제됨',
    ar: 'تم محو البيانات',
    he: 'נתונים נמחקו לצמיתות',
  },
  standalone: true,
  affectedUser: 'required',
  metadata: ANY_METADATA,
});

/** One entry's `sensitive()` values were made unreadable. */
export const DataRedacted = defineInternalEvent('data.redacted', {
  label: {
    en: 'Data redacted',
    de: 'Daten geschwärzt',
    fr: 'Données masquées',
    es: 'Datos ocultados',
    'pt-BR': 'Dados ocultados',
    ja: 'データ墨消し',
    'zh-CN': '数据已遮蔽',
    it: 'Dati oscurati',
    nl: 'Gegevens onleesbaar gemaakt',
    ko: '데이터 마스킹됨',
    ar: 'تم حجب البيانات',
    he: 'נתונים הושחרו',
  },
  standalone: true,
  target: 'audit_entry',
  metadata: ANY_METADATA,
  privacy: REASON,
});

export const AuditLogPurged = defineInternalEvent('audit_log.purged', {
  label: {
    en: 'Audit log purged',
    de: 'Audit-Log bereinigt',
    fr: "Journal d'audit purgé",
    es: 'Registro de auditoría depurado',
    'pt-BR': 'Log de auditoria expurgado',
    ja: '監査ログのパージ',
    'zh-CN': '审计日志已清理',
    it: 'Log di audit ripulito',
    nl: 'Auditlog opgeruimd',
    ko: '감사 로그 정리됨',
    ar: 'تم تطهير سجل التدقيق',
    he: 'יומן ביקורת נוקה',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

export const AuditLogSubjectExported = defineInternalEvent('audit_log.subject_exported', {
  label: {
    en: 'Subject data exported',
    de: 'Personendaten exportiert',
    fr: 'Données de la personne exportées',
    es: 'Datos del titular exportados',
    'pt-BR': 'Dados do titular exportados',
    ja: '対象者データのエクスポート',
    'zh-CN': '数据主体数据已导出',
    it: "Dati dell'interessato esportati",
    nl: 'Gegevens van betrokkene geëxporteerd',
    ko: '정보 주체 데이터 내보냄',
    ar: 'تم تصدير بيانات صاحب البيانات',
    he: 'נתוני נושא המידע יוצאו',
  },
  standalone: true,
  affectedUser: 'required',
  metadata: ANY_METADATA,
});

/** `{ kekId, count }`: how many of the tenant's keys one batch moved to the KEK `kekId`. */
export const AuditLogKeysRewrapped = defineInternalEvent('audit_log.keys_rewrapped', {
  label: {
    en: 'Encryption keys rewrapped',
    de: 'Schlüssel neu verpackt',
    fr: 'Clés de chiffrement réencapsulées',
    es: 'Claves de cifrado reenvueltas',
    'pt-BR': 'Chaves de criptografia reencapsuladas',
    ja: '暗号鍵の再ラップ',
    'zh-CN': '加密密钥已重新封装',
    it: 'Chiavi di crittografia reincapsulate',
    nl: 'Versleutelingssleutels opnieuw verpakt',
    ko: '암호화 키 재래핑됨',
    ar: 'تمت إعادة تغليف مفاتيح التشفير',
    he: 'מפתחות ההצפנה נעטפו מחדש',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

export const LIFECYCLE_EVENTS = [
  AuditLogKeysRewrapped,
  AuditLogHoldPlaced,
  AuditLogHoldReleased,
  DataErased,
  DataRedacted,
  AuditLogPurged,
  AuditLogSubjectExported,
];
