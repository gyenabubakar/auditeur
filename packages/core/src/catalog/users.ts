/**
 * An app-wide user account, changed by an administrator: its role and whether it may sign in.
 * A role within one workspace is `member.role_updated` instead. The affected user is the account.
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/** The `admin-granted` default alert reads `changes.after.role`, as for `member.role_updated`. */
export const UserRoleUpdated = defineEvent('user.role_updated', {
  affectedUser: 'required',
  changes: v.object({ role: v.string() }),
  label: {
    en: 'Role changed',
    de: 'Rolle geändert',
    fr: 'Rôle modifié',
    es: 'Rol cambiado',
    'pt-BR': 'Função alterada',
    ja: 'ロール変更',
    'zh-CN': '角色已更改',
    it: 'Ruolo modificato',
    nl: 'Rol gewijzigd',
    ko: '역할 변경됨',
    ar: 'تم تغيير الدور',
    he: 'התפקיד שונה',
  },
  describe: {
    en: (e) => d`${e.actor} changed the role of ${e.affectedUser} to ${e.changes?.after?.role}`,
    de: (e) =>
      d`${e.actor} hat die Rolle von ${e.affectedUser} auf ${e.changes?.after?.role} geändert`,
    fr: (e) => d`${e.actor} a changé le rôle de ${e.affectedUser} en ${e.changes?.after?.role}`,
    es: (e) => d`${e.actor} cambió el rol de ${e.affectedUser} a ${e.changes?.after?.role}`,
    'pt-BR': (e) =>
      d`${e.actor} alterou a função de ${e.affectedUser} para ${e.changes?.after?.role}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のロールを${e.changes?.after?.role}に変更しました`,
    'zh-CN': (e) => d`${e.actor}将${e.affectedUser}的角色更改为${e.changes?.after?.role}`,
    it: (e) =>
      d`${e.actor} ha modificato il ruolo di ${e.affectedUser} in ${e.changes?.after?.role}`,
    nl: (e) =>
      d`${e.actor} heeft de rol van ${e.affectedUser} gewijzigd naar ${e.changes?.after?.role}`,
    ko: (e) =>
      d`${e.actor}이(가) ${e.affectedUser}의 역할을 ${e.changes?.after?.role}(으)로 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} دور ${e.affectedUser} إلى ${e.changes?.after?.role}`,
    he: (e) => d`${e.actor} שינה את התפקיד של ${e.affectedUser} ל-${e.changes?.after?.role}`,
  },
});

/**
 * `expiresAt`: when the ban ends, as an ISO date; left out for a ban with no end. A free-text
 * reason can name people, so it is encrypted with the entry's own key.
 */
export const UserBanned = defineEvent('user.banned', {
  affectedUser: 'required',
  metadata: v.object({ reason: v.optional(v.string()), expiresAt: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  label: {
    en: 'User banned',
    de: 'Benutzer gesperrt',
    fr: 'Utilisateur banni',
    es: 'Usuario baneado',
    'pt-BR': 'Usuário banido',
    ja: 'ユーザー利用停止',
    'zh-CN': '用户已封禁',
    it: 'Utente bannato',
    nl: 'Gebruiker verbannen',
    ko: '사용자 차단됨',
    ar: 'تم حظر المستخدم',
    he: 'המשתמש נחסם',
  },
  describe: {
    en: (e) => d`${e.actor} banned ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} gesperrt`,
    fr: (e) => d`${e.actor} a banni ${e.affectedUser}`,
    es: (e) => d`${e.actor} baneó a ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} baniu ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}を利用停止にしました`,
    'zh-CN': (e) => d`${e.actor}封禁了${e.affectedUser}`,
    it: (e) => d`${e.actor} ha bannato ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft ${e.affectedUser} verbannen`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}을(를) 차단했습니다`,
    ar: (e) => d`حظر ${e.actor} ${e.affectedUser}`,
    he: (e) => d`${e.actor} חסם את ${e.affectedUser}`,
  },
});

export const UserUnbanned = defineEvent('user.unbanned', {
  affectedUser: 'required',
  label: {
    en: 'User unbanned',
    de: 'Sperre aufgehoben',
    fr: 'Utilisateur débanni',
    es: 'Usuario desbaneado',
    'pt-BR': 'Usuário desbanido',
    ja: 'ユーザー利用停止解除',
    'zh-CN': '用户已解封',
    it: 'Utente sbloccato',
    nl: 'Verbanning opgeheven',
    ko: '사용자 차단 해제됨',
    ar: 'تم رفع الحظر عن المستخدم',
    he: 'חסימת המשתמש הוסרה',
  },
  describe: {
    en: (e) => d`${e.actor} lifted the ban on ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Sperre von ${e.affectedUser} aufgehoben`,
    fr: (e) => d`${e.actor} a levé le bannissement de ${e.affectedUser}`,
    es: (e) => d`${e.actor} levantó el baneo de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} removeu o banimento de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}の利用停止を解除しました`,
    'zh-CN': (e) => d`${e.actor}解除了对${e.affectedUser}的封禁`,
    it: (e) => d`${e.actor} ha revocato il ban di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft de verbanning van ${e.affectedUser} opgeheven`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 차단을 해제했습니다`,
    ar: (e) => d`رفع ${e.actor} الحظر عن ${e.affectedUser}`,
    he: (e) => d`${e.actor} הסיר את החסימה של ${e.affectedUser}`,
  },
});
