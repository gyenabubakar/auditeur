/**
 * Data that left or entered the app in bulk.
 *
 * `data.exported` and `data.imported` are the app's own; `data.erased` and `data.redacted` are
 * written by auditeur itself (`audit.erase()`, `audit.redact()`) and are here so that one
 * import lists the whole group. They are always registered, so passing them in `events` is
 * not needed. An export of the audit log itself is `audit_log.exported`, also written by
 * auditeur.
 *
 * Both are `standalone`: an export is a read, and a large import often runs in batches with
 * no single transaction.
 */
import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export { DataErased, DataRedacted } from '~/lifecycle/events.ts';

/**
 * `resource` names what was exported, such as `invoices`; `format` is such as `csv`. Pass
 * `affectedUser` when the export is one person's data, such as an access request.
 */
export const DataExported = defineEvent('data.exported', {
  standalone: true,
  affectedUser: 'optional',
  metadata: v.object({
    resource: v.string(),
    format: v.string(),
    count: v.optional(v.pipe(v.number(), v.finite())),
  }),
  label: {
    en: 'Data exported',
    de: 'Daten exportiert',
    fr: 'Données exportées',
    es: 'Datos exportados',
    'pt-BR': 'Dados exportados',
    ja: 'データエクスポート',
    'zh-CN': '数据已导出',
    it: 'Dati esportati',
    nl: 'Gegevens geëxporteerd',
    ko: '데이터 내보냄',
    ar: 'تم تصدير البيانات',
    he: 'נתונים יוצאו',
  },
  describe: {
    en: (e) => d`${e.actor} exported ${e.metadata.resource} as ${e.metadata.format}`,
    de: (e) => d`${e.actor} hat ${e.metadata.resource} als ${e.metadata.format} exportiert`,
    fr: (e) => d`${e.actor} a exporté ${e.metadata.resource} au format ${e.metadata.format}`,
    es: (e) => d`${e.actor} exportó ${e.metadata.resource} en formato ${e.metadata.format}`,
    'pt-BR': (e) => d`${e.actor} exportou ${e.metadata.resource} em formato ${e.metadata.format}`,
    ja: (e) =>
      d`${e.actor}が${e.metadata.resource}を${e.metadata.format}形式でエクスポートしました`,
    'zh-CN': (e) => d`${e.actor}以 ${e.metadata.format} 格式导出了${e.metadata.resource}`,
    it: (e) => d`${e.actor} ha esportato ${e.metadata.resource} in formato ${e.metadata.format}`,
    nl: (e) => d`${e.actor} heeft ${e.metadata.resource} geëxporteerd als ${e.metadata.format}`,
    ko: (e) =>
      d`${e.actor}이(가) ${e.metadata.format} 형식으로 ${e.metadata.resource} 데이터를 내보냈습니다`,
    ar: (e) => d`صُدّر ${e.metadata.resource} بصيغة ${e.metadata.format} بواسطة ${e.actor}`,
    he: (e) => d`${e.metadata.resource} יוצא בפורמט ${e.metadata.format} על ידי ${e.actor}`,
  },
});

export const DataImported = defineEvent('data.imported', {
  standalone: true,
  metadata: v.object({
    resource: v.string(),
    format: v.optional(v.string()),
    count: v.optional(v.pipe(v.number(), v.finite())),
  }),
  label: {
    en: 'Data imported',
    de: 'Daten importiert',
    fr: 'Données importées',
    es: 'Datos importados',
    'pt-BR': 'Dados importados',
    ja: 'データインポート',
    'zh-CN': '数据已导入',
    it: 'Dati importati',
    nl: 'Gegevens geïmporteerd',
    ko: '데이터 가져옴',
    ar: 'تم استيراد البيانات',
    he: 'נתונים יובאו',
  },
  describe: {
    en: (e) => d`${e.actor} imported ${e.metadata.resource}`,
    de: (e) => d`${e.actor} hat ${e.metadata.resource} importiert`,
    fr: (e) => d`${e.actor} a importé ${e.metadata.resource}`,
    es: (e) => d`${e.actor} importó ${e.metadata.resource}`,
    'pt-BR': (e) => d`${e.actor} importou ${e.metadata.resource}`,
    ja: (e) => d`${e.actor}が${e.metadata.resource}をインポートしました`,
    'zh-CN': (e) => d`${e.actor}导入了${e.metadata.resource}`,
    it: (e) => d`${e.actor} ha importato ${e.metadata.resource}`,
    nl: (e) => d`${e.actor} heeft ${e.metadata.resource} geïmporteerd`,
    ko: (e) => d`${e.actor}이(가) ${e.metadata.resource} 데이터를 가져왔습니다`,
    ar: (e) => d`استُورد ${e.metadata.resource} بواسطة ${e.actor}`,
    he: (e) => d`${e.metadata.resource} יובא על ידי ${e.actor}`,
  },
});
