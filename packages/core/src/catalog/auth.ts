/**
 * Sign-in and account security events.
 *
 * Logins, logouts and blocks are `standalone`: they often happen inside an auth library, with
 * no transaction of yours to join. The changes to an account (MFA, password) are not: log them
 * in the transaction that makes the change.
 *
 * `auth.login_failed` coalesces repeats of the same identifier from the same IP: past 5 in
 * 10 minutes, only a count is kept. A different identifier or IP is never folded in, so a
 * credential-stuffing run (many identifiers) keeps one entry per identifier. Copy the event
 * without `coalesce` if you need every attempt one by one.
 */
import * as v from 'valibot';
import { defineEvent, pii } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/** `affectedUser`: the account signed in to, so a person's own activity can be found by it. */
export const AuthLoginSucceeded = defineEvent('auth.login_succeeded', {
  standalone: true,
  affectedUser: 'optional',
  /** `method`: such as `password`, `passkey`, `sso`, `oauth` or `magic_link`. */
  metadata: v.object({ method: v.string(), mfa: v.optional(v.boolean()) }),
  label: {
    en: 'Logged in',
    de: 'Angemeldet',
    fr: 'Connecté',
    es: 'Sesión iniciada',
    'pt-BR': 'Login realizado',
    ja: 'ログイン',
    'zh-CN': '已登录',
    it: 'Accesso effettuato',
    nl: 'Ingelogd',
    ko: '로그인됨',
    ar: 'تم تسجيل الدخول',
    he: 'התחברות בוצעה',
  },
  describe: {
    en: (e) => d`${e.actor} logged in`,
    de: (e) => d`${e.actor} hat sich angemeldet`,
    fr: (e) => d`Connexion de ${e.actor}`,
    es: (e) => d`${e.actor} inició sesión`,
    'pt-BR': (e) => d`${e.actor} fez login`,
    ja: (e) => d`${e.actor}がログインしました`,
    'zh-CN': (e) => d`${e.actor}登录了`,
    it: (e) => d`${e.actor} ha effettuato l'accesso`,
    nl: (e) => d`${e.actor} heeft ingelogd`,
    ko: (e) => d`${e.actor}이(가) 로그인했습니다`,
    ar: (e) => d`سجّل ${e.actor} الدخول`,
    he: (e) => d`${e.actor} התחבר`,
  },
});

/**
 * The actor is usually `anonymous`. Pass `affectedUser` when the identifier belongs to an
 * account: the identifier is then encrypted under that person's key, so erasing them hides it.
 */
export const AuthLoginFailed = defineEvent('auth.login_failed', {
  standalone: true,
  affectedUser: 'optional',
  /** `reason`: such as `invalid_credentials`, `mfa_failed` or `account_disabled`. */
  metadata: v.object({ identifier: v.string(), reason: v.string() }),
  privacy: { 'metadata.identifier': pii('affectedUser') },
  coalesce: {
    key: (e) => [e.origin?.ip ?? null, e.metadata.identifier ?? null],
    after: 5,
    window: '10m',
  },
  label: {
    en: 'Login failed',
    de: 'Anmeldung fehlgeschlagen',
    fr: 'Connexion échouée',
    es: 'Inicio de sesión fallido',
    'pt-BR': 'Falha no login',
    ja: 'ログイン失敗',
    'zh-CN': '登录失败',
    it: 'Accesso non riuscito',
    nl: 'Inloggen mislukt',
    ko: '로그인 실패',
    ar: 'فشل تسجيل الدخول',
    he: 'ההתחברות נכשלה',
  },
  describe: {
    en: (e) => d`A login as ${e.metadata.identifier} failed`,
    de: (e) => d`Anmeldung als ${e.metadata.identifier} fehlgeschlagen`,
    fr: (e) => d`Échec de la connexion en tant que ${e.metadata.identifier}`,
    es: (e) => d`Falló el inicio de sesión como ${e.metadata.identifier}`,
    'pt-BR': (e) => d`Falha no login como ${e.metadata.identifier}`,
    ja: (e) => d`${e.metadata.identifier}としてのログインに失敗しました`,
    'zh-CN': (e) => d`以${e.metadata.identifier}登录失败了`,
    it: (e) => d`Accesso come ${e.metadata.identifier} non riuscito`,
    nl: (e) => d`Inloggen als ${e.metadata.identifier} is mislukt`,
    ko: (e) => d`${e.metadata.identifier}(으)로 로그인에 실패했습니다`,
    ar: (e) => d`فشل تسجيل الدخول باسم ${e.metadata.identifier}`,
    he: (e) => d`ההתחברות בשם ${e.metadata.identifier} נכשלה`,
  },
});

/** A rate limit or lock stopped a login before the password was checked. */
export const AuthLoginBlocked = defineEvent('auth.login_blocked', {
  standalone: true,
  affectedUser: 'optional',
  /** `reason`: such as `too_many_attempts`, `account_locked` or `ip_blocked`. */
  metadata: v.object({ identifier: v.string(), reason: v.string(), until: v.optional(v.string()) }),
  privacy: { 'metadata.identifier': pii('affectedUser') },
  label: {
    en: 'Login blocked',
    de: 'Anmeldung blockiert',
    fr: 'Connexion bloquée',
    es: 'Inicio de sesión bloqueado',
    'pt-BR': 'Login bloqueado',
    ja: 'ログインをブロック',
    'zh-CN': '登录被阻止',
    it: 'Accesso bloccato',
    nl: 'Inloggen geblokkeerd',
    ko: '로그인 차단됨',
    ar: 'تم حظر تسجيل الدخول',
    he: 'ההתחברות נחסמה',
  },
  describe: {
    en: (e) => d`A login as ${e.metadata.identifier} was blocked`,
    de: (e) => d`Anmeldung als ${e.metadata.identifier} wurde blockiert`,
    fr: (e) => d`Connexion en tant que ${e.metadata.identifier} bloquée`,
    es: (e) => d`Se bloqueó el inicio de sesión como ${e.metadata.identifier}`,
    'pt-BR': (e) => d`O login como ${e.metadata.identifier} foi bloqueado`,
    ja: (e) => d`${e.metadata.identifier}としてのログインがブロックされました`,
    'zh-CN': (e) => d`以${e.metadata.identifier}登录被阻止了`,
    it: (e) => d`L'accesso come ${e.metadata.identifier} è stato bloccato`,
    nl: (e) => d`Inloggen als ${e.metadata.identifier} is geblokkeerd`,
    ko: (e) => d`${e.metadata.identifier}(으)로 로그인이 차단되었습니다`,
    ar: (e) => d`تم حظر تسجيل الدخول باسم ${e.metadata.identifier}`,
    he: (e) => d`ההתחברות בשם ${e.metadata.identifier} נחסמה`,
  },
});

/** `affectedUser`: the account signed out of. */
export const AuthLogout = defineEvent('auth.logout', {
  standalone: true,
  affectedUser: 'optional',
  label: {
    en: 'Logged out',
    de: 'Abgemeldet',
    fr: 'Déconnecté',
    es: 'Sesión cerrada',
    'pt-BR': 'Logout realizado',
    ja: 'ログアウト',
    'zh-CN': '已退出登录',
    it: 'Disconnesso',
    nl: 'Uitgelogd',
    ko: '로그아웃됨',
    ar: 'تم تسجيل الخروج',
    he: 'התנתקות בוצעה',
  },
  describe: {
    en: (e) => d`${e.actor} logged out`,
    de: (e) => d`${e.actor} hat sich abgemeldet`,
    fr: (e) => d`Déconnexion de ${e.actor}`,
    es: (e) => d`${e.actor} cerró sesión`,
    'pt-BR': (e) => d`${e.actor} fez logout`,
    ja: (e) => d`${e.actor}がログアウトしました`,
    'zh-CN': (e) => d`${e.actor}退出登录了`,
    it: (e) => d`${e.actor} si è disconnesso`,
    nl: (e) => d`${e.actor} heeft uitgelogd`,
    ko: (e) => d`${e.actor}이(가) 로그아웃했습니다`,
    ar: (e) => d`سجّل ${e.actor} الخروج`,
    he: (e) => d`${e.actor} התנתק`,
  },
});

/** `method`: such as `totp`, `webauthn` or `sms`. */
export const AuthMfaEnabled = defineEvent('auth.mfa_enabled', {
  affectedUser: 'required',
  metadata: v.object({ method: v.string() }),
  label: {
    en: 'MFA enabled',
    de: 'MFA aktiviert',
    fr: 'MFA activée',
    es: 'MFA activada',
    'pt-BR': 'MFA ativada',
    ja: 'MFAを有効化',
    'zh-CN': '已启用 MFA',
    it: 'MFA attivata',
    nl: 'MFA ingeschakeld',
    ko: 'MFA 활성화됨',
    ar: 'تم تفعيل MFA',
    he: 'MFA הופעל',
  },
  describe: {
    en: (e) => d`${e.actor} turned on two-factor authentication for ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Zwei-Faktor-Authentifizierung für ${e.affectedUser} aktiviert`,
    fr: (e) => d`${e.actor} a activé l'authentification à deux facteurs pour ${e.affectedUser}`,
    es: (e) => d`${e.actor} activó la autenticación de dos factores para ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} ativou a autenticação de dois fatores para ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}の二要素認証を有効にしました`,
    'zh-CN': (e) => d`${e.actor}为${e.affectedUser}启用了双重身份验证`,
    it: (e) => d`${e.actor} ha attivato l'autenticazione a due fattori per ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft tweestapsverificatie ingeschakeld voor ${e.affectedUser}`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 2단계 인증을 활성화했습니다`,
    ar: (e) => d`فعّل ${e.actor} المصادقة الثنائية لـ ${e.affectedUser}`,
    he: (e) => d`${e.actor} הפעיל אימות דו-שלבי עבור ${e.affectedUser}`,
  },
});

export const AuthMfaDisabled = defineEvent('auth.mfa_disabled', {
  affectedUser: 'required',
  metadata: v.object({ method: v.string() }),
  label: {
    en: 'MFA disabled',
    de: 'MFA deaktiviert',
    fr: 'MFA désactivée',
    es: 'MFA desactivada',
    'pt-BR': 'MFA desativada',
    ja: 'MFAを無効化',
    'zh-CN': '已停用 MFA',
    it: 'MFA disattivata',
    nl: 'MFA uitgeschakeld',
    ko: 'MFA 비활성화됨',
    ar: 'تم تعطيل MFA',
    he: 'MFA הושבת',
  },
  describe: {
    en: (e) => d`${e.actor} turned off two-factor authentication for ${e.affectedUser}`,
    de: (e) =>
      d`${e.actor} hat die Zwei-Faktor-Authentifizierung für ${e.affectedUser} deaktiviert`,
    fr: (e) => d`${e.actor} a désactivé l'authentification à deux facteurs pour ${e.affectedUser}`,
    es: (e) => d`${e.actor} desactivó la autenticación de dos factores para ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} desativou a autenticação de dois fatores para ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}の二要素認証を無効にしました`,
    'zh-CN': (e) => d`${e.actor}为${e.affectedUser}停用了双重身份验证`,
    it: (e) => d`${e.actor} ha disattivato l'autenticazione a due fattori per ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft tweestapsverificatie uitgeschakeld voor ${e.affectedUser}`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 2단계 인증을 비활성화했습니다`,
    ar: (e) => d`عطّل ${e.actor} المصادقة الثنائية لـ ${e.affectedUser}`,
    he: (e) => d`${e.actor} השבית אימות דו-שלבי עבור ${e.affectedUser}`,
  },
});

/** The password itself is never part of the event. `reset` is true for a reset link. */
export const AuthPasswordChanged = defineEvent('auth.password_changed', {
  affectedUser: 'required',
  metadata: v.object({ reset: v.boolean() }),
  label: {
    en: 'Password changed',
    de: 'Passwort geändert',
    fr: 'Mot de passe modifié',
    es: 'Contraseña cambiada',
    'pt-BR': 'Senha alterada',
    ja: 'パスワード変更',
    'zh-CN': '密码已更改',
    it: 'Password modificata',
    nl: 'Wachtwoord gewijzigd',
    ko: '비밀번호 변경됨',
    ar: 'تم تغيير كلمة المرور',
    he: 'הסיסמה שונתה',
  },
  describe: {
    en: (e) => d`${e.actor} changed the password of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat das Passwort von ${e.affectedUser} geändert`,
    fr: (e) => d`${e.actor} a modifié le mot de passe de ${e.affectedUser}`,
    es: (e) => d`${e.actor} cambió la contraseña de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} alterou a senha de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のパスワードを変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了${e.affectedUser}的密码`,
    it: (e) => d`${e.actor} ha modificato la password di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft het wachtwoord van ${e.affectedUser} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 비밀번호를 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} كلمة مرور ${e.affectedUser}`,
    he: (e) => d`${e.actor} שינה את הסיסמה של ${e.affectedUser}`,
  },
});

/** `reason`: such as `password_changed`, `user` or `admin`. */
export const AuthSessionsRevoked = defineEvent('auth.sessions_revoked', {
  standalone: true,
  affectedUser: 'required',
  metadata: v.object({
    count: v.optional(v.pipe(v.number(), v.finite())),
    reason: v.optional(v.string()),
  }),
  label: {
    en: 'Sessions revoked',
    de: 'Sitzungen beendet',
    fr: 'Sessions fermées',
    es: 'Sesiones cerradas',
    'pt-BR': 'Sessões encerradas',
    ja: 'セッション終了',
    'zh-CN': '会话已结束',
    it: 'Sessioni terminate',
    nl: 'Sessies beëindigd',
    ko: '세션 종료됨',
    ar: 'تم إنهاء الجلسات',
    he: 'ההפעלות הסתיימו',
  },
  describe: {
    en: (e) => d`${e.actor} ended the sessions of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Sitzungen von ${e.affectedUser} beendet`,
    fr: (e) => d`${e.actor} a fermé les sessions de ${e.affectedUser}`,
    es: (e) => d`${e.actor} cerró las sesiones de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} encerrou as sessões de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のセッションを終了しました`,
    'zh-CN': (e) => d`${e.actor}结束了${e.affectedUser}的会话`,
    it: (e) => d`${e.actor} ha terminato le sessioni di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft de sessies van ${e.affectedUser} beëindigd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 세션을 종료했습니다`,
    ar: (e) => d`أنهى ${e.actor} جلسات ${e.affectedUser}`,
    he: (e) => d`${e.actor} סיים את ההפעלות של ${e.affectedUser}`,
  },
});

/**
 * `method`: how the account came to be, such as `password`, `oauth`, `magic_link` or `admin`.
 * The actor is the new user when they signed up, or whoever created the account for them.
 */
export const AuthUserCreated = defineEvent('auth.user_created', {
  affectedUser: 'required',
  metadata: v.object({ method: v.string() }),
  label: {
    en: 'Account created',
    de: 'Konto erstellt',
    fr: 'Compte créé',
    es: 'Cuenta creada',
    'pt-BR': 'Conta criada',
    ja: 'アカウント作成',
    'zh-CN': '账号已创建',
    it: 'Account creato',
    nl: 'Account aangemaakt',
    ko: '계정 생성됨',
    ar: 'تم إنشاء الحساب',
    he: 'החשבון נוצר',
  },
  describe: {
    en: (e) => d`An account was created for ${e.affectedUser}`,
    de: (e) => d`Für ${e.affectedUser} wurde ein Konto erstellt`,
    fr: (e) => d`Un compte a été créé pour ${e.affectedUser}`,
    es: (e) => d`Se creó una cuenta para ${e.affectedUser}`,
    'pt-BR': (e) => d`Uma conta foi criada para ${e.affectedUser}`,
    ja: (e) => d`${e.affectedUser}のアカウントが作成されました`,
    'zh-CN': (e) => d`已为${e.affectedUser}创建了账号`,
    it: (e) => d`È stato creato un account per ${e.affectedUser}`,
    nl: (e) => d`Er is een account aangemaakt voor ${e.affectedUser}`,
    ko: (e) => d`${e.affectedUser}의 계정이 생성되었습니다`,
    ar: (e) => d`تم إنشاء حساب لـ ${e.affectedUser}`,
    he: (e) => d`נוצר חשבון עבור ${e.affectedUser}`,
  },
});

export const AuthUserDeleted = defineEvent('auth.user_deleted', {
  affectedUser: 'required',
  label: {
    en: 'Account deleted',
    de: 'Konto gelöscht',
    fr: 'Compte supprimé',
    es: 'Cuenta eliminada',
    'pt-BR': 'Conta excluída',
    ja: 'アカウント削除',
    'zh-CN': '账号已删除',
    it: 'Account eliminato',
    nl: 'Account verwijderd',
    ko: '계정 삭제됨',
    ar: 'تم حذف الحساب',
    he: 'החשבון נמחק',
  },
  describe: {
    en: (e) => d`${e.actor} deleted the account of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat das Konto von ${e.affectedUser} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé le compte de ${e.affectedUser}`,
    es: (e) => d`${e.actor} eliminó la cuenta de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} excluiu a conta de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のアカウントを削除しました`,
    'zh-CN': (e) => d`${e.actor}删除了${e.affectedUser}的账号`,
    it: (e) => d`${e.actor} ha eliminato l'account di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft het account van ${e.affectedUser} verwijderd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 계정을 삭제했습니다`,
    ar: (e) => d`حذف ${e.actor} حساب ${e.affectedUser}`,
    he: (e) => d`${e.actor} מחק את החשבון של ${e.affectedUser}`,
  },
});

/** Both addresses are encrypted under the person's key, so erasing them hides both. */
export const AuthEmailChanged = defineEvent('auth.email_changed', {
  affectedUser: 'required',
  changes: v.object({ email: v.string() }),
  privacy: { 'changes.email': pii('affectedUser') },
  label: {
    en: 'Email changed',
    de: 'E-Mail-Adresse geändert',
    fr: 'Adresse e-mail modifiée',
    es: 'Correo electrónico cambiado',
    'pt-BR': 'E-mail alterado',
    ja: 'メールアドレス変更',
    'zh-CN': '邮箱已更改',
    it: 'E-mail modificata',
    nl: 'E-mailadres gewijzigd',
    ko: '이메일 변경됨',
    ar: 'تم تغيير البريد الإلكتروني',
    he: 'האימייל שונה',
  },
  describe: {
    en: (e) => d`${e.actor} changed the email of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die E-Mail-Adresse von ${e.affectedUser} geändert`,
    fr: (e) => d`${e.actor} a modifié l'adresse e-mail de ${e.affectedUser}`,
    es: (e) => d`${e.actor} cambió el correo electrónico de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} alterou o e-mail de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のメールアドレスを変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了${e.affectedUser}的邮箱`,
    it: (e) => d`${e.actor} ha modificato l'e-mail di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft het e-mailadres van ${e.affectedUser} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 이메일을 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} البريد الإلكتروني لـ ${e.affectedUser}`,
    he: (e) => d`${e.actor} שינה את האימייל של ${e.affectedUser}`,
  },
});

/** `provider`: the sign-in provider now linked to the account, such as `google` or `github`. */
export const AuthAccountLinked = defineEvent('auth.account_linked', {
  affectedUser: 'required',
  metadata: v.object({ provider: v.string() }),
  label: {
    en: 'Account linked',
    de: 'Konto verknüpft',
    fr: 'Compte lié',
    es: 'Cuenta vinculada',
    'pt-BR': 'Conta vinculada',
    ja: 'アカウント連携',
    'zh-CN': '账号已关联',
    it: 'Account collegato',
    nl: 'Account gekoppeld',
    ko: '계정 연결됨',
    ar: 'تم ربط الحساب',
    he: 'החשבון קושר',
  },
  describe: {
    en: (e) => d`${e.actor} linked ${e.metadata.provider} to the account of ${e.affectedUser}`,
    de: (e) =>
      d`${e.actor} hat ${e.metadata.provider} mit dem Konto von ${e.affectedUser} verknüpft`,
    fr: (e) => d`${e.actor} a lié ${e.metadata.provider} au compte de ${e.affectedUser}`,
    es: (e) => d`${e.actor} vinculó ${e.metadata.provider} a la cuenta de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} vinculou ${e.metadata.provider} à conta de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.metadata.provider}を${e.affectedUser}のアカウントに連携しました`,
    'zh-CN': (e) => d`${e.actor}将${e.metadata.provider}关联到了${e.affectedUser}的账号`,
    it: (e) => d`${e.actor} ha collegato ${e.metadata.provider} all'account di ${e.affectedUser}`,
    nl: (e) =>
      d`${e.actor} heeft ${e.metadata.provider} gekoppeld aan het account van ${e.affectedUser}`,
    ko: (e) =>
      d`${e.actor}이(가) ${e.metadata.provider}을(를) ${e.affectedUser}의 계정에 연결했습니다`,
    ar: (e) => d`ربط ${e.actor} ${e.metadata.provider} بحساب ${e.affectedUser}`,
    he: (e) => d`${e.actor} קישר את ${e.metadata.provider} לחשבון של ${e.affectedUser}`,
  },
});

export const AuthAccountUnlinked = defineEvent('auth.account_unlinked', {
  affectedUser: 'required',
  metadata: v.object({ provider: v.string() }),
  label: {
    en: 'Account unlinked',
    de: 'Konto getrennt',
    fr: 'Compte délié',
    es: 'Cuenta desvinculada',
    'pt-BR': 'Conta desvinculada',
    ja: 'アカウント連携解除',
    'zh-CN': '账号已取消关联',
    it: 'Account scollegato',
    nl: 'Account ontkoppeld',
    ko: '계정 연결 해제됨',
    ar: 'تم فصل الحساب',
    he: 'קישור החשבון הוסר',
  },
  describe: {
    en: (e) => d`${e.actor} unlinked ${e.metadata.provider} from the account of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat ${e.metadata.provider} vom Konto von ${e.affectedUser} getrennt`,
    fr: (e) => d`${e.actor} a délié ${e.metadata.provider} du compte de ${e.affectedUser}`,
    es: (e) => d`${e.actor} desvinculó ${e.metadata.provider} de la cuenta de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} desvinculou ${e.metadata.provider} da conta de ${e.affectedUser}`,
    ja: (e) =>
      d`${e.actor}が${e.affectedUser}のアカウントから${e.metadata.provider}の連携を解除しました`,
    'zh-CN': (e) => d`${e.actor}取消了${e.affectedUser}的账号与${e.metadata.provider}的关联`,
    it: (e) => d`${e.actor} ha scollegato ${e.metadata.provider} dall'account di ${e.affectedUser}`,
    nl: (e) =>
      d`${e.actor} heeft ${e.metadata.provider} ontkoppeld van het account van ${e.affectedUser}`,
    ko: (e) =>
      d`${e.actor}이(가) ${e.affectedUser}의 계정에서 ${e.metadata.provider}의 연결을 해제했습니다`,
    ar: (e) => d`فصل ${e.actor} ${e.metadata.provider} عن حساب ${e.affectedUser}`,
    he: (e) => d`${e.actor} הסיר את הקישור של ${e.metadata.provider} מהחשבון של ${e.affectedUser}`,
  },
});

/** The codes themselves are never part of the event. */
export const AuthMfaBackupCodesRegenerated = defineEvent('auth.mfa_backup_codes_regenerated', {
  affectedUser: 'required',
  label: {
    en: 'Backup codes regenerated',
    de: 'Backup-Codes neu erstellt',
    fr: 'Codes de secours régénérés',
    es: 'Códigos de respaldo regenerados',
    'pt-BR': 'Códigos de backup regenerados',
    ja: 'バックアップコード再生成',
    'zh-CN': '备份码已重新生成',
    it: 'Codici di backup rigenerati',
    nl: 'Back-upcodes opnieuw gegenereerd',
    ko: '백업 코드 재생성됨',
    ar: 'تم تجديد رموز النسخ الاحتياطي',
    he: 'קודי גיבוי נוצרו מחדש',
  },
  describe: {
    en: (e) => d`${e.actor} made new backup codes for ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat neue Backup-Codes für ${e.affectedUser} erstellt`,
    fr: (e) => d`${e.actor} a généré de nouveaux codes de secours pour ${e.affectedUser}`,
    es: (e) => d`${e.actor} generó nuevos códigos de respaldo para ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} gerou novos códigos de backup para ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}の新しいバックアップコードを生成しました`,
    'zh-CN': (e) => d`${e.actor}为${e.affectedUser}生成了新的备份码`,
    it: (e) => d`${e.actor} ha generato nuovi codici di backup per ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft nieuwe back-upcodes gemaakt voor ${e.affectedUser}`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 새 백업 코드를 생성했습니다`,
    ar: (e) => d`أنشأ ${e.actor} رموز نسخ احتياطي جديدة لـ ${e.affectedUser}`,
    he: (e) => d`${e.actor} יצר קודי גיבוי חדשים עבור ${e.affectedUser}`,
  },
});

/** The target is the connection, named after its provider, such as `Okta`. */
export const AuthSsoEnabled = defineEvent('auth.sso_enabled', {
  target: 'sso_connection',
  metadata: v.object({
    protocol: v.picklist(['saml', 'oidc']),
    domains: v.optional(v.array(v.string())),
  }),
  label: {
    en: 'SSO enabled',
    de: 'SSO aktiviert',
    fr: 'SSO activé',
    es: 'SSO activado',
    'pt-BR': 'SSO ativado',
    ja: 'SSOを有効化',
    'zh-CN': '已启用 SSO',
    it: 'SSO attivato',
    nl: 'SSO ingeschakeld',
    ko: 'SSO 활성화됨',
    ar: 'تم تفعيل SSO',
    he: 'SSO הופעל',
  },
  describe: {
    en: (e) => d`${e.actor} turned on single sign-on with ${e.target}`,
    de: (e) => d`${e.actor} hat Single Sign-on über ${e.target} aktiviert`,
    fr: (e) => d`${e.actor} a activé l'authentification unique via ${e.target}`,
    es: (e) => d`${e.actor} activó el inicio de sesión único con ${e.target}`,
    'pt-BR': (e) => d`${e.actor} ativou o login único com ${e.target}`,
    ja: (e) => d`${e.actor}が${e.target}とのシングルサインオンを有効にしました`,
    'zh-CN': (e) => d`${e.actor}启用了与${e.target}的单点登录`,
    it: (e) => d`${e.actor} ha attivato il single sign-on con ${e.target}`,
    nl: (e) => d`${e.actor} heeft single sign-on ingeschakeld met ${e.target}`,
    ko: (e) => d`${e.actor}이(가) ${e.target}을(를) 통한 싱글 사인온을 활성화했습니다`,
    ar: (e) => d`فعّل ${e.actor} تسجيل الدخول الموحّد عبر ${e.target}`,
    he: (e) => d`${e.actor} הפעיל התחברות יחידה דרך ${e.target}`,
  },
});

/** The target is the connection that was removed. */
export const AuthSsoDisabled = defineEvent('auth.sso_disabled', {
  target: 'sso_connection',
  label: {
    en: 'SSO disabled',
    de: 'SSO deaktiviert',
    fr: 'SSO désactivé',
    es: 'SSO desactivado',
    'pt-BR': 'SSO desativado',
    ja: 'SSOを無効化',
    'zh-CN': '已停用 SSO',
    it: 'SSO disattivato',
    nl: 'SSO uitgeschakeld',
    ko: 'SSO 비활성화됨',
    ar: 'تم تعطيل SSO',
    he: 'SSO הושבת',
  },
  describe: {
    en: (e) => d`${e.actor} turned off single sign-on with ${e.target}`,
    de: (e) => d`${e.actor} hat Single Sign-on über ${e.target} deaktiviert`,
    fr: (e) => d`${e.actor} a désactivé l'authentification unique via ${e.target}`,
    es: (e) => d`${e.actor} desactivó el inicio de sesión único con ${e.target}`,
    'pt-BR': (e) => d`${e.actor} desativou o login único com ${e.target}`,
    ja: (e) => d`${e.actor}が${e.target}とのシングルサインオンを無効にしました`,
    'zh-CN': (e) => d`${e.actor}停用了与${e.target}的单点登录`,
    it: (e) => d`${e.actor} ha disattivato il single sign-on con ${e.target}`,
    nl: (e) => d`${e.actor} heeft single sign-on met ${e.target} uitgeschakeld`,
    ko: (e) => d`${e.actor}이(가) ${e.target}을(를) 통한 싱글 사인온을 비활성화했습니다`,
    ar: (e) => d`عطّل ${e.actor} تسجيل الدخول الموحّد عبر ${e.target}`,
    he: (e) => d`${e.actor} השבית התחברות יחידה דרך ${e.target}`,
  },
});

/**
 * `changes` holds the connection's issuer, domains and whether they are verified.
 * `configChanged` says whether its OIDC or SAML settings changed: they hold secrets, so their
 * values are never logged.
 */
export const AuthSsoUpdated = defineEvent('auth.sso_updated', {
  target: 'sso_connection',
  changes: v.partial(
    v.object({ issuer: v.string(), domains: v.array(v.string()), domainVerified: v.boolean() }),
  ),
  metadata: v.object({ configChanged: v.boolean() }),
  label: {
    en: 'SSO changed',
    de: 'SSO geändert',
    fr: 'SSO modifié',
    es: 'SSO modificado',
    'pt-BR': 'SSO alterado',
    ja: 'SSOを変更',
    'zh-CN': '已更改 SSO',
    it: 'SSO modificato',
    nl: 'SSO gewijzigd',
    ko: 'SSO 변경됨',
    ar: 'تم تعديل SSO',
    he: 'SSO שונה',
  },
  describe: {
    en: (e) => d`${e.actor} changed single sign-on with ${e.target}`,
    de: (e) => d`${e.actor} hat Single Sign-on über ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié l'authentification unique via ${e.target}`,
    es: (e) => d`${e.actor} modificó el inicio de sesión único con ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou o login único com ${e.target}`,
    ja: (e) => d`${e.actor}が${e.target}とのシングルサインオンを変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了与${e.target}的单点登录`,
    it: (e) => d`${e.actor} ha modificato il single sign-on con ${e.target}`,
    nl: (e) => d`${e.actor} heeft single sign-on met ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target}을(를) 통한 싱글 사인온을 변경했습니다`,
    ar: (e) => d`عدّل ${e.actor} تسجيل الدخول الموحّد عبر ${e.target}`,
    he: (e) => d`${e.actor} שינה התחברות יחידה דרך ${e.target}`,
  },
});

/** The connection's domains were proved to be the organization's, by a DNS record. */
export const AuthSsoDomainVerified = defineEvent('auth.sso_domain_verified', {
  target: 'sso_connection',
  metadata: v.object({ domains: v.array(v.string()) }),
  label: {
    en: 'SSO domain verified',
    de: 'SSO-Domain verifiziert',
    fr: 'Domaine SSO vérifié',
    es: 'Dominio SSO verificado',
    'pt-BR': 'Domínio SSO verificado',
    ja: 'SSOドメインを検証',
    'zh-CN': 'SSO 域名已验证',
    it: 'Dominio SSO verificato',
    nl: 'SSO-domein geverifieerd',
    ko: 'SSO 도메인 확인됨',
    ar: 'تم التحقق من نطاق SSO',
    he: 'דומיין SSO אומת',
  },
  describe: {
    en: (e) => d`${e.actor} verified the domain of ${e.target}`,
    de: (e) => d`${e.actor} hat die Domain von ${e.target} verifiziert`,
    fr: (e) => d`${e.actor} a vérifié le domaine de ${e.target}`,
    es: (e) => d`${e.actor} verificó el dominio de ${e.target}`,
    'pt-BR': (e) => d`${e.actor} verificou o domínio de ${e.target}`,
    ja: (e) => d`${e.actor}が${e.target}のドメインを検証しました`,
    'zh-CN': (e) => d`${e.actor}验证了${e.target}的域名`,
    it: (e) => d`${e.actor} ha verificato il dominio di ${e.target}`,
    nl: (e) => d`${e.actor} heeft het domein van ${e.target} geverifieerd`,
    ko: (e) => d`${e.actor}이(가) ${e.target}의 도메인을 확인했습니다`,
    ar: (e) => d`تحقّق ${e.actor} من نطاق ${e.target}`,
    he: (e) => d`${e.actor} אימת את הדומיין של ${e.target}`,
  },
});

/**
 * `name`: what the person called the passkey, such as `Ada's phone`. It can name them, so it is
 * encrypted under their key.
 */
export const AuthPasskeyAdded = defineEvent('auth.passkey_added', {
  affectedUser: 'required',
  metadata: v.object({ passkeyId: v.string(), name: v.optional(v.string()) }),
  privacy: { 'metadata.name': pii('affectedUser') },
  label: {
    en: 'Passkey added',
    de: 'Passkey hinzugefügt',
    fr: "Clé d'accès ajoutée",
    es: 'Llave de acceso añadida',
    'pt-BR': 'Chave de acesso adicionada',
    ja: 'パスキー追加',
    'zh-CN': '已添加通行密钥',
    it: 'Passkey aggiunta',
    nl: 'Passkey toegevoegd',
    ko: '패스키 추가됨',
    ar: 'تمت إضافة مفتاح مرور',
    he: 'מפתח גישה נוסף',
  },
  describe: {
    en: (e) => d`${e.actor} added a passkey for ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat einen Passkey für ${e.affectedUser} hinzugefügt`,
    fr: (e) => d`${e.actor} a ajouté une clé d'accès pour ${e.affectedUser}`,
    es: (e) => d`${e.actor} añadió una llave de acceso para ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} adicionou uma chave de acesso para ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のパスキーを追加しました`,
    'zh-CN': (e) => d`${e.actor}为${e.affectedUser}添加了通行密钥`,
    it: (e) => d`${e.actor} ha aggiunto una passkey per ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft een passkey toegevoegd voor ${e.affectedUser}`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 패스키를 추가했습니다`,
    ar: (e) => d`أضاف ${e.actor} مفتاح مرور لـ ${e.affectedUser}`,
    he: (e) => d`${e.actor} הוסיף מפתח גישה עבור ${e.affectedUser}`,
  },
});

export const AuthPasskeyRemoved = defineEvent('auth.passkey_removed', {
  affectedUser: 'required',
  metadata: v.object({ passkeyId: v.string(), name: v.optional(v.string()) }),
  privacy: { 'metadata.name': pii('affectedUser') },
  label: {
    en: 'Passkey removed',
    de: 'Passkey entfernt',
    fr: "Clé d'accès supprimée",
    es: 'Llave de acceso eliminada',
    'pt-BR': 'Chave de acesso removida',
    ja: 'パスキー削除',
    'zh-CN': '已删除通行密钥',
    it: 'Passkey rimossa',
    nl: 'Passkey verwijderd',
    ko: '패스키 삭제됨',
    ar: 'تمت إزالة مفتاح مرور',
    he: 'מפתח גישה הוסר',
  },
  describe: {
    en: (e) => d`${e.actor} removed a passkey of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat einen Passkey von ${e.affectedUser} entfernt`,
    fr: (e) => d`${e.actor} a supprimé une clé d'accès de ${e.affectedUser}`,
    es: (e) => d`${e.actor} eliminó una llave de acceso de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} removeu uma chave de acesso de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のパスキーを削除しました`,
    'zh-CN': (e) => d`${e.actor}删除了${e.affectedUser}的通行密钥`,
    it: (e) => d`${e.actor} ha rimosso una passkey di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft een passkey van ${e.affectedUser} verwijderd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 패스키를 삭제했습니다`,
    ar: (e) => d`أزال ${e.actor} مفتاح مرور من حساب ${e.affectedUser}`,
    he: (e) => d`${e.actor} הסיר מפתח גישה של ${e.affectedUser}`,
  },
});

/** Both names can name the person, so they are encrypted under their key. */
export const AuthPasskeyRenamed = defineEvent('auth.passkey_renamed', {
  affectedUser: 'required',
  changes: v.object({ name: v.nullable(v.string()) }),
  metadata: v.object({ passkeyId: v.string() }),
  privacy: { 'changes.name': pii('affectedUser') },
  label: {
    en: 'Passkey renamed',
    de: 'Passkey umbenannt',
    fr: "Clé d'accès renommée",
    es: 'Llave de acceso renombrada',
    'pt-BR': 'Chave de acesso renomeada',
    ja: 'パスキー名変更',
    'zh-CN': '已重命名通行密钥',
    it: 'Passkey rinominata',
    nl: 'Passkey hernoemd',
    ko: '패스키 이름 변경됨',
    ar: 'تمت إعادة تسمية مفتاح مرور',
    he: 'שם מפתח הגישה שונה',
  },
  describe: {
    en: (e) => d`${e.actor} renamed a passkey of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat einen Passkey von ${e.affectedUser} umbenannt`,
    fr: (e) => d`${e.actor} a renommé une clé d'accès de ${e.affectedUser}`,
    es: (e) => d`${e.actor} cambió el nombre de una llave de acceso de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} renomeou uma chave de acesso de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のパスキーの名前を変更しました`,
    'zh-CN': (e) => d`${e.actor}重命名了${e.affectedUser}的通行密钥`,
    it: (e) => d`${e.actor} ha rinominato una passkey di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft een passkey van ${e.affectedUser} hernoemd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 패스키 이름을 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} اسم مفتاح مرور في حساب ${e.affectedUser}`,
    he: (e) => d`${e.actor} שינה את השם של מפתח גישה של ${e.affectedUser}`,
  },
});

/** Both usernames are personal data, encrypted under the person's key. */
export const AuthUsernameChanged = defineEvent('auth.username_changed', {
  affectedUser: 'required',
  changes: v.object({ username: v.string() }),
  privacy: { 'changes.username': pii('affectedUser') },
  label: {
    en: 'Username changed',
    de: 'Benutzername geändert',
    fr: "Nom d'utilisateur modifié",
    es: 'Nombre de usuario cambiado',
    'pt-BR': 'Nome de usuário alterado',
    ja: 'ユーザー名変更',
    'zh-CN': '用户名已更改',
    it: 'Nome utente modificato',
    nl: 'Gebruikersnaam gewijzigd',
    ko: '사용자 이름 변경됨',
    ar: 'تم تغيير اسم المستخدم',
    he: 'שם המשתמש שונה',
  },
  describe: {
    en: (e) => d`${e.actor} changed the username of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat den Benutzernamen von ${e.affectedUser} geändert`,
    fr: (e) => d`${e.actor} a modifié le nom d'utilisateur de ${e.affectedUser}`,
    es: (e) => d`${e.actor} cambió el nombre de usuario de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} alterou o nome de usuário de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}のユーザー名を変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了${e.affectedUser}的用户名`,
    it: (e) => d`${e.actor} ha modificato il nome utente di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft de gebruikersnaam van ${e.affectedUser} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 사용자 이름을 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} اسم المستخدم لـ ${e.affectedUser}`,
    he: (e) => d`${e.actor} שינה את שם המשתמש של ${e.affectedUser}`,
  },
});

/** Both numbers are personal data, encrypted under the person's key. */
export const AuthPhoneNumberChanged = defineEvent('auth.phone_number_changed', {
  affectedUser: 'required',
  changes: v.object({ phoneNumber: v.string() }),
  privacy: { 'changes.phoneNumber': pii('affectedUser') },
  label: {
    en: 'Phone number changed',
    de: 'Telefonnummer geändert',
    fr: 'Numéro de téléphone modifié',
    es: 'Número de teléfono cambiado',
    'pt-BR': 'Número de telefone alterado',
    ja: '電話番号変更',
    'zh-CN': '手机号已更改',
    it: 'Numero di telefono modificato',
    nl: 'Telefoonnummer gewijzigd',
    ko: '전화번호 변경됨',
    ar: 'تم تغيير رقم الهاتف',
    he: 'מספר הטלפון שונה',
  },
  describe: {
    en: (e) => d`${e.actor} changed the phone number of ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat die Telefonnummer von ${e.affectedUser} geändert`,
    fr: (e) => d`${e.actor} a modifié le numéro de téléphone de ${e.affectedUser}`,
    es: (e) => d`${e.actor} cambió el número de teléfono de ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} alterou o número de telefone de ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}の電話番号を変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了${e.affectedUser}的手机号`,
    it: (e) => d`${e.actor} ha modificato il numero di telefono di ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft het telefoonnummer van ${e.affectedUser} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}의 전화번호를 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} رقم هاتف ${e.affectedUser}`,
    he: (e) => d`${e.actor} שינה את מספר הטלפון של ${e.affectedUser}`,
  },
});
