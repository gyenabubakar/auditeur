/**
 * Staff acting as a customer's user.
 *
 * Log both events with the impersonation actor, `{ type: 'impersonation', operator, subject }`,
 * like every action taken during the session: the `impersonation-used` default alert
 * (`actor_type:impersonation`) then fires as soon as it starts. The affected user is the
 * subject. Both are `standalone`, since a session often starts inside an auth library.
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';
import type { ActorView, UserView } from '~/query/view.ts';

/** The staff member, also when the app logs them as a plain `user` actor. */
function operatorOf(actor: ActorView): ActorView | UserView {
  return actor.type === 'impersonation' ? actor.operator : actor;
}

/**
 * `reason`: why staff needed it, when the tool asks for one. Free text can name people, so it
 * is `sensitive()`.
 */
export const ImpersonationStarted = defineEvent('impersonation.started', {
  standalone: true,
  affectedUser: 'required',
  metadata: v.object({ reason: v.optional(v.string()), ticket: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  label: {
    en: 'Impersonation started',
    de: 'Identitätswechsel gestartet',
    fr: "Emprunt d'identité démarré",
    es: 'Acceso como usuario iniciado',
    'pt-BR': 'Acesso como usuário iniciado',
    ja: '代理ログイン開始',
    'zh-CN': '代用户登录已开始',
    it: 'Accesso come utente avviato',
    nl: 'Inloggen als gebruiker gestart',
    ko: '사용자로 접속 시작됨',
    ar: 'بدء الوصول بصفة مستخدم',
    he: 'התחלת גישה כמשתמש',
  },
  describe: {
    en: (e) => d`${operatorOf(e.actor)} started acting as ${e.affectedUser}`,
    de: (e) => d`${operatorOf(e.actor)} hat begonnen, als ${e.affectedUser} zu handeln`,
    fr: (e) => d`${operatorOf(e.actor)} a commencé à agir en tant que ${e.affectedUser}`,
    es: (e) => d`${operatorOf(e.actor)} comenzó a actuar como ${e.affectedUser}`,
    'pt-BR': (e) => d`${operatorOf(e.actor)} começou a agir como ${e.affectedUser}`,
    ja: (e) => d`${operatorOf(e.actor)}が${e.affectedUser}として操作を開始しました`,
    'zh-CN': (e) => d`${operatorOf(e.actor)}开始以${e.affectedUser}的身份操作了`,
    it: (e) => d`${operatorOf(e.actor)} ha iniziato ad agire come ${e.affectedUser}`,
    nl: (e) => d`${operatorOf(e.actor)} is gestart met handelen als ${e.affectedUser}`,
    ko: (e) => d`${operatorOf(e.actor)}이(가) ${e.affectedUser}(으)로 활동을 시작했습니다`,
    ar: (e) => d`بدأ ${operatorOf(e.actor)} العمل بصفة ${e.affectedUser}`,
    he: (e) => d`${operatorOf(e.actor)} החל לפעול בתור ${e.affectedUser}`,
  },
});

export const ImpersonationEnded = defineEvent('impersonation.ended', {
  standalone: true,
  affectedUser: 'required',
  label: {
    en: 'Impersonation ended',
    de: 'Identitätswechsel beendet',
    fr: "Emprunt d'identité terminé",
    es: 'Acceso como usuario finalizado',
    'pt-BR': 'Acesso como usuário encerrado',
    ja: '代理ログイン終了',
    'zh-CN': '代用户登录已结束',
    it: 'Accesso come utente terminato',
    nl: 'Inloggen als gebruiker beëindigd',
    ko: '사용자로 접속 종료됨',
    ar: 'انتهاء الوصول بصفة مستخدم',
    he: 'סיום גישה כמשתמש',
  },
  describe: {
    en: (e) => d`${operatorOf(e.actor)} stopped acting as ${e.affectedUser}`,
    de: (e) => d`${operatorOf(e.actor)} hat aufgehört, als ${e.affectedUser} zu handeln`,
    fr: (e) => d`${operatorOf(e.actor)} a cessé d'agir en tant que ${e.affectedUser}`,
    es: (e) => d`${operatorOf(e.actor)} dejó de actuar como ${e.affectedUser}`,
    'pt-BR': (e) => d`${operatorOf(e.actor)} deixou de agir como ${e.affectedUser}`,
    ja: (e) => d`${operatorOf(e.actor)}が${e.affectedUser}としての操作を終了しました`,
    'zh-CN': (e) => d`${operatorOf(e.actor)}不再以${e.affectedUser}的身份操作了`,
    it: (e) => d`${operatorOf(e.actor)} ha smesso di agire come ${e.affectedUser}`,
    nl: (e) => d`${operatorOf(e.actor)} is gestopt met handelen als ${e.affectedUser}`,
    ko: (e) => d`${operatorOf(e.actor)}이(가) ${e.affectedUser}(으)로서의 활동을 종료했습니다`,
    ar: (e) => d`أنهى ${operatorOf(e.actor)} العمل بصفة ${e.affectedUser}`,
    he: (e) => d`${operatorOf(e.actor)} סיים לפעול בתור ${e.affectedUser}`,
  },
});
