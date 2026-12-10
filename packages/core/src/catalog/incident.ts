/**
 * The human response to an incident: who took it on, and who closed it. The outage itself is
 * monitoring data, not an audit event. The target is the incident.
 *
 * Both are `standalone`: they are often logged from an incident tool's webhook, with no
 * transaction of yours. A free-text note can name people, so it is `sensitive()`.
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const IncidentAcknowledged = defineEvent('incident.acknowledged', {
  standalone: true,
  target: 'incident',
  metadata: v.object({ severity: v.optional(v.string()), note: v.optional(v.string()) }),
  privacy: { 'metadata.note': sensitive() },
  label: {
    en: 'Incident acknowledged',
    de: 'Vorfall bestätigt',
    fr: 'Incident pris en charge',
    es: 'Incidente reconocido',
    'pt-BR': 'Incidente reconhecido',
    ja: 'インシデント確認済み',
    'zh-CN': '事件已确认',
    it: 'Incidente preso in carico',
    nl: 'Incident bevestigd',
    ko: '인시던트 확인됨',
    ar: 'تم الإقرار باستلام الحادثة',
    he: 'אירוע התקבל לטיפול',
  },
  describe: {
    en: (e) => d`${e.actor} acknowledged the incident ${e.target}`,
    de: (e) => d`${e.actor} hat den Vorfall ${e.target} bestätigt`,
    fr: (e) => d`${e.actor} a pris en charge l'incident ${e.target}`,
    es: (e) => d`${e.actor} reconoció el incidente ${e.target}`,
    'pt-BR': (e) => d`${e.actor} reconheceu o incidente ${e.target}`,
    ja: (e) => d`${e.actor}がインシデント${e.target}を確認しました`,
    'zh-CN': (e) => d`${e.actor}确认了事件 ${e.target}`,
    it: (e) => d`${e.actor} ha preso in carico l'incidente ${e.target}`,
    nl: (e) => d`${e.actor} heeft het incident ${e.target} bevestigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 인시던트를 확인했습니다`,
    ar: (e) => d`أُقرّ باستلام الحادثة ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`האירוע ${e.target} התקבל לטיפול על ידי ${e.actor}`,
  },
});

export const IncidentResolved = defineEvent('incident.resolved', {
  standalone: true,
  target: 'incident',
  metadata: v.object({ severity: v.optional(v.string()), note: v.optional(v.string()) }),
  privacy: { 'metadata.note': sensitive() },
  label: {
    en: 'Incident resolved',
    de: 'Vorfall behoben',
    fr: 'Incident résolu',
    es: 'Incidente resuelto',
    'pt-BR': 'Incidente resolvido',
    ja: 'インシデント解決',
    'zh-CN': '事件已解决',
    it: 'Incidente risolto',
    nl: 'Incident opgelost',
    ko: '인시던트 해결됨',
    ar: 'تم حل الحادثة',
    he: 'אירוע נפתר',
  },
  describe: {
    en: (e) => d`${e.actor} resolved the incident ${e.target}`,
    de: (e) => d`${e.actor} hat den Vorfall ${e.target} behoben`,
    fr: (e) => d`${e.actor} a résolu l'incident ${e.target}`,
    es: (e) => d`${e.actor} resolvió el incidente ${e.target}`,
    'pt-BR': (e) => d`${e.actor} resolveu o incidente ${e.target}`,
    ja: (e) => d`${e.actor}がインシデント${e.target}を解決しました`,
    'zh-CN': (e) => d`${e.actor}解决了事件 ${e.target}`,
    it: (e) => d`${e.actor} ha risolto l'incidente ${e.target}`,
    nl: (e) => d`${e.actor} heeft het incident ${e.target} opgelost`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 인시던트를 해결했습니다`,
    ar: (e) => d`حُلّت الحادثة ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`האירוע ${e.target} נפתר על ידי ${e.actor}`,
  },
});
