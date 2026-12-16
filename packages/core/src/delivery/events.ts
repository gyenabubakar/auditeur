import { defineInternalEvent } from '~/events/index.ts';
import { ANY_METADATA } from '~/query/internal-events.ts';

/**
 * A stream is a way for entries to leave the system, so each change to one is logged. The
 * target is the stream; the metadata never holds its destination's credentials.
 */
export const AuditLogStreamCreated = defineInternalEvent('audit_log.stream_created', {
  label: {
    en: 'Stream created',
    de: 'Stream erstellt',
    fr: 'Flux créé',
    es: 'Flujo creado',
    'pt-BR': 'Stream criado',
    ja: 'ストリーム作成',
    'zh-CN': '日志流已创建',
    it: 'Stream creato',
    nl: 'Stream aangemaakt',
    ko: '스트림 생성됨',
    ar: 'تم إنشاء تدفق السجل',
    he: 'זרם יומן נוצר',
  },
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

export const AuditLogStreamUpdated = defineInternalEvent('audit_log.stream_updated', {
  label: {
    en: 'Stream updated',
    de: 'Stream aktualisiert',
    fr: 'Flux mis à jour',
    es: 'Flujo actualizado',
    'pt-BR': 'Stream atualizado',
    ja: 'ストリーム更新',
    'zh-CN': '日志流已更新',
    it: 'Stream aggiornato',
    nl: 'Stream bijgewerkt',
    ko: '스트림 업데이트됨',
    ar: 'تم تحديث تدفق السجل',
    he: 'זרם יומן עודכן',
  },
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

export const AuditLogStreamDeleted = defineInternalEvent('audit_log.stream_deleted', {
  label: {
    en: 'Stream deleted',
    de: 'Stream gelöscht',
    fr: 'Flux supprimé',
    es: 'Flujo eliminado',
    'pt-BR': 'Stream excluído',
    ja: 'ストリーム削除',
    'zh-CN': '日志流已删除',
    it: 'Stream eliminato',
    nl: 'Stream verwijderd',
    ko: '스트림 삭제됨',
    ar: 'تم حذف تدفق السجل',
    he: 'זרם יומן נמחק',
  },
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

/** Someone sent a stream a sample entry, to check its settings. The metadata says if it worked. */
export const AuditLogStreamTested = defineInternalEvent('audit_log.stream_tested', {
  label: {
    en: 'Stream test sent',
    de: 'Stream-Test gesendet',
    fr: 'Test de flux envoyé',
    es: 'Prueba de flujo enviada',
    'pt-BR': 'Teste de stream enviado',
    ja: 'ストリームテスト送信',
    'zh-CN': '日志流测试已发送',
    it: 'Test dello stream inviato',
    nl: 'Streamtest verzonden',
    ko: '스트림 테스트 전송됨',
    ar: 'أُرسل اختبار تدفق السجل',
    he: 'בדיקת זרם יומן נשלחה',
  },
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

/** A stream failed too many times in a row: it keeps retrying, more slowly. */
export const AuditLogStreamFailing = defineInternalEvent('audit_log.stream_failing', {
  label: {
    en: 'Stream failing',
    de: 'Stream fehlerhaft',
    fr: 'Flux en échec',
    es: 'Flujo con errores',
    'pt-BR': 'Stream com falhas',
    ja: 'ストリーム障害',
    'zh-CN': '日志流出错',
    it: 'Stream in errore',
    nl: 'Stream faalt',
    ko: '스트림 오류 발생',
    ar: 'تدفق السجل يفشل',
    he: 'זרם יומן נכשל',
  },
  standalone: true,
  target: 'audit_stream',
  metadata: ANY_METADATA,
});

/**
 * How many entries of one event and key a coalescing window held back. The key can hold an IP
 * or an id, so the entry stores only `keyHash`: an HMAC of the key with the tenant's
 * `secret-hmac` key, never the key itself.
 */
export const AuditLogCoalesced = defineInternalEvent('audit_log.coalesced', {
  label: {
    en: 'Entries grouped',
    de: 'Einträge zusammengefasst',
    fr: 'Entrées regroupées',
    es: 'Entradas agrupadas',
    'pt-BR': 'Entradas agrupadas',
    ja: 'エントリのグループ化',
    'zh-CN': '条目已合并',
    it: 'Voci raggruppate',
    nl: 'Items samengevoegd',
    ko: '항목 그룹화됨',
    ar: 'تم تجميع الإدخالات',
    he: 'רשומות קובצו',
  },
  standalone: true,
  metadata: ANY_METADATA,
});

export const DELIVERY_EVENTS = [
  AuditLogStreamCreated,
  AuditLogStreamUpdated,
  AuditLogStreamDeleted,
  AuditLogStreamTested,
  AuditLogStreamFailing,
  AuditLogCoalesced,
];
