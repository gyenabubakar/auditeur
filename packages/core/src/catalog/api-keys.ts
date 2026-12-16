/**
 * API keys: who made them, what they may do, and when they were refused. `affectedUser` is the
 * person who owns the key, when a person does, so their own activity can be found by it.
 *
 * The key itself is never stored. `api_key.created` takes it as `metadata.token` only to keep a
 * keyed fingerprint, so a leaked key can be matched to the entry that created it.
 *
 * `api_key.used_denied` coalesces by key and scope: past 3 in an hour, only a count is kept.
 * A script that keeps calling something it may not call says nothing more with each try. A key
 * that tries many scopes, as a stolen key might, keeps one entry per scope.
 */
import * as v from 'valibot';
import { defineEvent, secret, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/** `expiresAt` is an ISO date, or `null` for a key that never expires. */
export const ApiKeyCreated = defineEvent('api_key.created', {
  target: 'api_key',
  affectedUser: 'optional',
  changes: v.object({
    name: v.nullable(v.string()),
    scopes: v.array(v.string()),
    expiresAt: v.nullable(v.string()),
  }),
  metadata: v.object({ token: v.optional(v.string()) }),
  privacy: { 'metadata.token': secret({ mask: 'fingerprint' }) },
  label: {
    en: 'API key created',
    de: 'API-Schlüssel erstellt',
    fr: "Clé d'API créée",
    es: 'Clave de API creada',
    'pt-BR': 'Chave de API criada',
    ja: 'APIキー作成',
    'zh-CN': 'API 密钥已创建',
    it: 'Chiave API creata',
    nl: 'API-sleutel aangemaakt',
    ko: 'API 키 생성됨',
    ar: 'تم إنشاء مفتاح API',
    he: 'מפתח API נוצר',
  },
  describe: {
    en: (e) => d`${e.actor} created the API key ${e.target}`,
    de: (e) => d`${e.actor} hat den API-Schlüssel ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé la clé d'API ${e.target}`,
    es: (e) => d`${e.actor} creó la clave de API ${e.target}`,
    'pt-BR': (e) => d`${e.actor} criou a chave de API ${e.target}`,
    ja: (e) => d`${e.actor}がAPIキー${e.target}を作成しました`,
    'zh-CN': (e) => d`${e.actor}创建了 API 密钥 ${e.target}`,
    it: (e) => d`${e.actor} ha creato la chiave API ${e.target}`,
    nl: (e) => d`${e.actor} heeft de API-sleutel ${e.target} aangemaakt`,
    ko: (e) => d`${e.actor}이(가) ${e.target} API 키를 생성했습니다`,
    ar: (e) => d`أُنشئ مفتاح API ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`מפתח API ${e.target} נוצר על ידי ${e.actor}`,
  },
});

/** The `api-key-scope-widened` default alert fires when `after` has a scope `before` lacks. */
export const ApiKeyScopesUpdated = defineEvent('api_key.scopes_updated', {
  target: 'api_key',
  affectedUser: 'optional',
  changes: v.object({ scopes: v.array(v.string()) }),
  label: {
    en: 'API key scopes changed',
    de: 'API-Schlüssel-Berechtigungen geändert',
    fr: "Autorisations de clé d'API modifiées",
    es: 'Permisos de clave de API modificados',
    'pt-BR': 'Permissões da chave de API alteradas',
    ja: 'APIキーのスコープ変更',
    'zh-CN': 'API 密钥权限已更改',
    it: 'Autorizzazioni chiave API modificate',
    nl: 'Machtigingen API-sleutel gewijzigd',
    ko: 'API 키 권한 변경됨',
    ar: 'تم تغيير صلاحيات مفتاح API',
    he: 'הרשאות מפתח API שונו',
  },
  describe: {
    en: (e) => d`${e.actor} changed the scopes of the API key ${e.target}`,
    de: (e) => d`${e.actor} hat die Berechtigungen des API-Schlüssels ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié les autorisations de la clé d'API ${e.target}`,
    es: (e) => d`${e.actor} modificó los permisos de la clave de API ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou as permissões da chave de API ${e.target}`,
    ja: (e) => d`${e.actor}がAPIキー${e.target}のスコープを変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了 API 密钥 ${e.target} 的权限`,
    it: (e) => d`${e.actor} ha modificato le autorizzazioni della chiave API ${e.target}`,
    nl: (e) => d`${e.actor} heeft de machtigingen van de API-sleutel ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} API 키의 권한을 변경했습니다`,
    ar: (e) => d`تم تغيير صلاحيات مفتاح API ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`הרשאות מפתח API ${e.target} שונו על ידי ${e.actor}`,
  },
});

/**
 * Any other change to a key, such as its name, its end date, or turning it off (`enabled`). Scopes
 * have their own event, `api_key.scopes_updated`.
 */
export const ApiKeyUpdated = defineEvent('api_key.updated', {
  target: 'api_key',
  affectedUser: 'optional',
  changes: v.record(v.string(), v.unknown()),
  label: {
    en: 'API key updated',
    de: 'API-Schlüssel geändert',
    fr: "Clé d'API modifiée",
    es: 'Clave de API modificada',
    'pt-BR': 'Chave de API alterada',
    ja: 'APIキー変更',
    'zh-CN': 'API 密钥已更改',
    it: 'Chiave API modificata',
    nl: 'API-sleutel gewijzigd',
    ko: 'API 키 변경됨',
    ar: 'تم تعديل مفتاح API',
    he: 'מפתח API עודכן',
  },
  describe: {
    en: (e) => d`${e.actor} changed the API key ${e.target}`,
    de: (e) => d`${e.actor} hat den API-Schlüssel ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié la clé d'API ${e.target}`,
    es: (e) => d`${e.actor} modificó la clave de API ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou a chave de API ${e.target}`,
    ja: (e) => d`${e.actor}がAPIキー${e.target}を変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了 API 密钥 ${e.target}`,
    it: (e) => d`${e.actor} ha modificato la chiave API ${e.target}`,
    nl: (e) => d`${e.actor} heeft de API-sleutel ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} API 키를 변경했습니다`,
    ar: (e) => d`عُدّل مفتاح API ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`מפתח API ${e.target} עודכן על ידי ${e.actor}`,
  },
});

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
export const ApiKeyRevoked = defineEvent('api_key.revoked', {
  target: 'api_key',
  affectedUser: 'optional',
  metadata: v.object({ reason: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  label: {
    en: 'API key revoked',
    de: 'API-Schlüssel widerrufen',
    fr: "Clé d'API révoquée",
    es: 'Clave de API revocada',
    'pt-BR': 'Chave de API revogada',
    ja: 'APIキー取り消し',
    'zh-CN': 'API 密钥已吊销',
    it: 'Chiave API revocata',
    nl: 'API-sleutel ingetrokken',
    ko: 'API 키 폐기됨',
    ar: 'تم إبطال مفتاح API',
    he: 'מפתח API בוטל',
  },
  describe: {
    en: (e) => d`${e.actor} revoked the API key ${e.target}`,
    de: (e) => d`${e.actor} hat den API-Schlüssel ${e.target} widerrufen`,
    fr: (e) => d`${e.actor} a révoqué la clé d'API ${e.target}`,
    es: (e) => d`${e.actor} revocó la clave de API ${e.target}`,
    'pt-BR': (e) => d`${e.actor} revogou a chave de API ${e.target}`,
    ja: (e) => d`${e.actor}がAPIキー${e.target}を取り消しました`,
    'zh-CN': (e) => d`${e.actor}吊销了 API 密钥 ${e.target}`,
    it: (e) => d`${e.actor} ha revocato la chiave API ${e.target}`,
    nl: (e) => d`${e.actor} heeft de API-sleutel ${e.target} ingetrokken`,
    ko: (e) => d`${e.actor}이(가) ${e.target} API 키를 폐기했습니다`,
    ar: (e) => d`أُبطل مفتاح API ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`מפתח API ${e.target} בוטל על ידי ${e.actor}`,
  },
});

/** A key past its end date was removed, usually by the auth library, with no one acting. */
export const ApiKeyExpired = defineEvent('api_key.expired', {
  target: 'api_key',
  affectedUser: 'optional',
  label: {
    en: 'API key expired',
    de: 'API-Schlüssel abgelaufen',
    fr: "Clé d'API expirée",
    es: 'Clave de API caducada',
    'pt-BR': 'Chave de API expirada',
    ja: 'APIキー期限切れ',
    'zh-CN': 'API 密钥已过期',
    it: 'Chiave API scaduta',
    nl: 'API-sleutel verlopen',
    ko: 'API 키 만료됨',
    ar: 'انتهت صلاحية مفتاح API',
    he: 'תוקף מפתח API פג',
  },
  describe: {
    en: (e) => d`The API key ${e.target} expired and was removed`,
    de: (e) => d`Der API-Schlüssel ${e.target} ist abgelaufen und wurde entfernt`,
    fr: (e) => d`La clé d'API ${e.target} a expiré et a été supprimée`,
    es: (e) => d`La clave de API ${e.target} caducó y se eliminó`,
    'pt-BR': (e) => d`A chave de API ${e.target} expirou e foi removida`,
    ja: (e) => d`APIキー${e.target}は有効期限が切れたため削除されました`,
    'zh-CN': (e) => d`API 密钥 ${e.target} 已过期并被删除`,
    it: (e) => d`La chiave API ${e.target} è scaduta ed è stata rimossa`,
    nl: (e) => d`De API-sleutel ${e.target} is verlopen en verwijderd`,
    ko: (e) => d`${e.target} API 키가 만료되어 삭제되었습니다`,
    ar: (e) => d`انتهت صلاحية مفتاح API ${e.target} وأُزيل`,
    he: (e) => d`מפתח API ${e.target} פג תוקפו והוסר`,
  },
});

/** Log it with the key as the actor. `scope` is the one it lacked. */
export const ApiKeyUsedDenied = defineEvent('api_key.used_denied', {
  standalone: true,
  metadata: v.object({ scope: v.string(), resource: v.optional(v.string()) }),
  coalesce: {
    key: (e) => [e.actor.type === 'api_key' ? e.actor.key.id : null, e.metadata.scope ?? null],
    after: 3,
    window: '1h',
  },
  label: {
    en: 'API key refused',
    de: 'API-Schlüssel abgelehnt',
    fr: "Clé d'API refusée",
    es: 'Clave de API rechazada',
    'pt-BR': 'Chave de API recusada',
    ja: 'APIキー拒否',
    'zh-CN': 'API 密钥被拒绝',
    it: 'Chiave API rifiutata',
    nl: 'API-sleutel geweigerd',
    ko: 'API 키 거부됨',
    ar: 'تم رفض مفتاح API',
    he: 'מפתח API נדחה',
  },
  describe: {
    en: (e) => d`${e.actor} was refused: it lacks the scope ${e.metadata.scope}`,
    de: (e) => d`Zugriff für ${e.actor} verweigert: Die Berechtigung ${e.metadata.scope} fehlt`,
    fr: (e) => d`Accès refusé à ${e.actor} : l'autorisation ${e.metadata.scope} manque`,
    es: (e) => d`Acceso denegado a ${e.actor}: le falta el permiso ${e.metadata.scope}`,
    'pt-BR': (e) => d`Acesso negado a ${e.actor}: falta a permissão ${e.metadata.scope}`,
    ja: (e) => d`${e.actor}は拒否されました。スコープ${e.metadata.scope}がありません`,
    'zh-CN': (e) => d`${e.actor}被拒绝：缺少权限 ${e.metadata.scope}`,
    it: (e) => d`Accesso negato a ${e.actor}: manca l'autorizzazione ${e.metadata.scope}`,
    nl: (e) => d`Toegang geweigerd voor ${e.actor}: de machtiging ${e.metadata.scope} ontbreekt`,
    ko: (e) => d`${e.actor}의 접근이 거부되었습니다: ${e.metadata.scope} 권한이 없습니다`,
    ar: (e) => d`رُفض وصول ${e.actor}: تنقصه الصلاحية ${e.metadata.scope}`,
    he: (e) => d`הגישה של ${e.actor} נדחתה: חסרה ההרשאה ${e.metadata.scope}`,
  },
});
