import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import type { AuditWriter } from '~/auditeur-types.ts';
import type { ActorInput } from '~/events/index.ts';

/**
 * The query fixture: a small workspace's year of audit entries, written with fixed times
 * (`source: 'external'`), so every filter below has one right answer on every adapter.
 */
const EXTERNAL = { source: 'external', standalone: true } as const;

const RoleChanged = defineEvent('member.role_updated', {
  ...EXTERNAL,
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  changes: v.object({ role: v.string() }),
});
const MemberRemoved = defineEvent('member.removed', {
  ...EXTERNAL,
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
});
const KeyRevoked = defineEvent('api_key.revoked', { ...EXTERNAL, target: 'api_key' });
const ReportExported = defineEvent('data.exported', { ...EXTERNAL, target: 'report' });
const LoginFailed = defineEvent('auth.login_failed', {
  ...EXTERNAL,
  affectedUser: 'required',
});
const SettingsUpdated = defineEvent('workspace.settings_updated', {
  ...EXTERNAL,
  target: 'workspace',
  // Partial: a side holds only the settings that changed.
  changes: v.partial(v.object({ plan: v.string(), seats: v.number() })),
});

export const FIXTURE_EVENTS = {
  RoleChanged,
  MemberRemoved,
  KeyRevoked,
  ReportExported,
  LoginFailed,
  SettingsUpdated,
};

// The fixture's events are standalone, so it never passes a `tx`: any instance's writer fits.
type FixtureWriter = AuditWriter<never, typeof FIXTURE_EVENTS>;

export const FIXTURE_TENANT = 'tenant_fixture';
export const OTHER_TENANT = 'tenant_other';

const ADA = { id: 'usr_ada', email: 'ada@acme.test', name: 'Ada' };
const BOB = { id: 'usr_bob', email: 'bob@acme.test', name: 'Bob' };
const TOM = { id: 'usr_tom', email: 'tom@acme.test', name: 'Tom' };
const SAM = { id: 'usr_sam', email: 'sam@support.test', name: 'Sam' };

const AS_ADA: ActorInput = { type: 'user', user: ADA };
const AS_BOB: ActorInput = { type: 'user', user: BOB };
const AS_KEY: ActorInput = {
  type: 'api_key',
  key: { id: 'key_ci', name: 'CI deploy key', prefix: 'ak_ci' },
  issuedBy: ADA,
};

const AS_BILLING: ActorInput = { type: 'system', name: 'billing' };
const AS_ASSISTANT: ActorInput = { type: 'agent', name: 'assistant', onBehalfOf: ADA };
const AS_SUPPORT: ActorInput = { type: 'impersonation', operator: SAM, subject: TOM };
const AS_ANONYMOUS: ActorInput = { type: 'anonymous' };

interface Row {
  tenantId?: string;
  actor: ActorInput;
  country: string | null;
  requestId: string;
  write(audit: FixtureWriter, occurredAt: string): Promise<unknown>;
  at: string;
}

function member(user: typeof BOB) {
  return { target: { id: user.id, name: user.name }, affectedUser: user };
}

function role(before: string, after: string) {
  return { changes: { fields: ['role'], before: { role: before }, after: { role: after } } };
}

/** The entries, oldest first. The comments number them for the answers below. */
const ROWS: Row[] = [
  // 1
  {
    at: '2026-01-05T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r1',
    write: (audit, at) =>
      audit.log.RoleChanged({ ...member(BOB), ...role('viewer', 'editor'), occurredAt: at }),
  },
  // 2
  {
    at: '2026-01-20T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r2',
    write: (audit, at) =>
      audit.log.RoleChanged({ ...member(TOM), ...role('viewer', 'admin'), occurredAt: at }),
  },
  // 3
  {
    at: '2026-02-02T09:00:00.000Z',
    actor: AS_BOB,
    country: 'US',
    requestId: 'r3',
    write: (audit, at) =>
      audit.log.RoleChanged({ ...member(TOM), ...role('admin', 'viewer'), occurredAt: at }),
  },
  // 4: denied
  {
    at: '2026-02-10T09:00:00.000Z',
    actor: AS_BOB,
    country: 'US',
    requestId: 'r4',
    write: (audit, at) =>
      audit.deny.RoleChanged({ ...member(ADA), reason: 'not an admin', occurredAt: at }),
  },
  // 5
  {
    at: '2026-02-14T09:00:00.000Z',
    actor: AS_KEY,
    country: 'GH',
    requestId: 'r5',
    write: (audit, at) =>
      audit.log.KeyRevoked({ target: { id: 'key_old', name: 'old key' }, occurredAt: at }),
  },
  // 6
  {
    at: '2026-02-28T09:00:00.000Z',
    actor: AS_BILLING,
    country: null,
    requestId: 'r6',
    write: (audit, at) =>
      audit.log.SettingsUpdated({
        target: { id: 'ws_acme', name: 'Acme' },
        changes: {
          fields: ['plan', 'seats'],
          before: { plan: 'free', seats: 3 },
          after: { plan: 'team', seats: 10 },
        },
        occurredAt: at,
      }),
  },
  // 7
  {
    at: '2026-03-01T09:00:00.000Z',
    actor: AS_ASSISTANT,
    country: 'GH',
    requestId: 'r7',
    write: (audit, at) =>
      audit.log.ReportExported({ target: { id: 'report_q1', name: 'Q1' }, occurredAt: at }),
  },
  // 8
  {
    at: '2026-03-03T09:00:00.000Z',
    actor: AS_SUPPORT,
    country: 'US',
    requestId: 'r8',
    write: (audit, at) =>
      audit.log.SettingsUpdated({
        target: { id: 'ws_acme', name: 'Acme' },
        changes: { fields: ['seats'], before: { seats: 10 }, after: { seats: 12 } },
        occurredAt: at,
      }),
  },
  // 9, 10, 11: denied logins, two in one request
  ...['2026-03-09T09:00:00.000Z', '2026-03-09T09:00:01.000Z', '2026-03-10T09:00:00.000Z'].map(
    (at, index): Row => ({
      at,
      actor: AS_ANONYMOUS,
      country: 'DE',
      requestId: index < 2 ? 'r9' : 'r10',
      write: (audit, time) =>
        audit.deny.LoginFailed({ affectedUser: TOM, reason: 'bad password', occurredAt: time }),
    }),
  ),
  // 12
  {
    at: '2026-03-15T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r11',
    write: (audit, at) => audit.log.MemberRemoved({ ...member(TOM), occurredAt: at }),
  },
  // 13: the last millisecond of March
  {
    at: '2026-03-31T23:59:59.999Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r12',
    write: (audit, at) =>
      audit.log.ReportExported({ target: { id: 'report_march', name: 'March' }, occurredAt: at }),
  },
  // 14: denied
  {
    at: '2026-04-01T09:00:00.000Z',
    actor: AS_BOB,
    country: 'US',
    requestId: 'r13',
    write: (audit, at) =>
      audit.deny.ReportExported({
        target: { id: 'report_april', name: 'April' },
        reason: 'no export permission',
        occurredAt: at,
      }),
  },
  // 15
  {
    at: '2026-04-02T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r14',
    write: (audit, at) =>
      audit.log.KeyRevoked({ target: { id: 'key_ci', name: 'CI deploy key' }, occurredAt: at }),
  },
  // 16
  {
    at: '2026-04-15T09:00:00.000Z',
    actor: AS_KEY,
    country: 'GH',
    requestId: 'r15',
    write: (audit, at) =>
      audit.log.SettingsUpdated({
        target: { id: 'ws_acme', name: 'Acme' },
        changes: { fields: ['plan'], before: { plan: 'team' }, after: { plan: 'business' } },
        occurredAt: at,
      }),
  },
  // In another tenant: never counted below.
  {
    tenantId: OTHER_TENANT,
    at: '2026-03-05T09:00:00.000Z',
    actor: AS_ADA,
    country: 'GH',
    requestId: 'r1',
    write: (audit, at) =>
      audit.log.RoleChanged({ ...member(BOB), ...role('viewer', 'admin'), occurredAt: at }),
  },
];

/** The part of an instance the fixture writes through. */
interface Binder {
  bind(context: object): FixtureWriter;
}

/** A question an auditor asks, as a filter, and its answer on the fixture tenant. */
interface Question {
  question: string;
  translations?: Readonly<Record<string, string>>;
  filter: string;
  count: number;
}

/** Writes the fixture through an instance, one entry per context. */
export async function writeFixture(audit: Binder): Promise<void> {
  for (const row of ROWS) {
    await row.write(
      audit.bind({
        tenantId: row.tenantId ?? FIXTURE_TENANT,
        actor: row.actor,
        requestId: row.requestId,
        origin: { country: row.country, ip: '203.0.113.9' },
      }),
      row.at,
    );
  }
}

/** Questions an auditor asks of the fixture tenant, as filters, with their answers. */
export const QUESTIONS: readonly Question[] = [
  {
    question: 'Every change to members',
    translations: {
      de: 'Jede Änderung an Mitgliedern',
      fr: 'Chaque modification des membres',
      es: 'Cada cambio en los miembros',
      'pt-BR': 'Cada alteração nos membros',
      it: 'Ogni modifica ai membri',
      nl: 'Elke wijziging van leden',
      ja: 'メンバーの変更すべて',
      'zh-CN': '对成员的每一次变更',
      ko: '멤버 변경 전체',
      ar: 'كل تغيير على الأعضاء',
      he: 'כל שינוי בחברים',
    },
    filter: 'action:member.*',
    count: 5,
  },
  {
    question: 'Role changes someone was refused',
    translations: {
      de: 'Rollenänderungen, die verweigert wurden',
      fr: 'Changements de rôle qui ont été refusés',
      es: 'Cambios de rol que fueron denegados',
      'pt-BR': 'Mudanças de função que foram negadas',
      it: 'Cambi di ruolo che sono stati negati',
      nl: 'Rolwijzigingen die zijn geweigerd',
      ja: '拒否されたロール変更',
      'zh-CN': '被拒绝的角色变更',
      ko: '거부된 역할 변경',
      ar: 'تغييرات الدور التي تم رفضها',
      he: 'שינויי תפקיד שנדחו',
    },
    filter: 'action:member.role_updated outcome:denied',
    count: 1,
  },
  {
    question: 'Everything refused',
    translations: {
      de: 'Alles, was verweigert wurde',
      fr: 'Tout ce qui a été refusé',
      es: 'Todo lo que fue denegado',
      'pt-BR': 'Tudo o que foi negado',
      it: 'Tutto ciò che è stato negato',
      nl: 'Alles wat is geweigerd',
      ja: '拒否されたものすべて',
      'zh-CN': '所有被拒绝的操作',
      ko: '거부된 모든 항목',
      ar: 'كل ما تم رفضه',
      he: 'כל מה שנדחה',
    },
    filter: 'outcome:denied',
    count: 5,
  },
  {
    question: "Ada's actions, found by her email",
    translations: {
      de: 'Adas Aktionen, gefunden über ihre E-Mail-Adresse',
      fr: 'Actions d’Ada, trouvées par son e-mail',
      es: 'Acciones de Ada, encontradas por su correo electrónico',
      'pt-BR': 'Ações da Ada, encontradas pelo e-mail dela',
      it: 'Azioni di Ada, trovate tramite la sua e-mail',
      nl: 'Acties van Ada, gevonden via haar e-mailadres',
      ja: 'Ada の操作（メールアドレスで検索）',
      'zh-CN': 'Ada 的操作（通过邮箱查找）',
      ko: 'Ada의 작업(이메일로 검색)',
      ar: 'إجراءات Ada، تم العثور عليها بالبريد الإلكتروني',
      he: 'פעולות של Ada, לפי כתובת דוא״ל',
    },
    filter: 'actor:ada@acme.test',
    count: 6,
  },
  {
    question: "Bob's actions, by id",
    translations: {
      de: 'Bobs Aktionen, nach ID',
      fr: 'Actions de Bob, par identifiant',
      es: 'Acciones de Bob, por ID',
      'pt-BR': 'Ações do Bob, por ID',
      it: 'Azioni di Bob, per ID',
      nl: 'Acties van Bob, op id',
      ja: 'Bob の操作（ID 指定）',
      'zh-CN': 'Bob 的操作（按 ID）',
      ko: 'Bob의 작업(ID 기준)',
      ar: 'إجراءات Bob، حسب المعرّف',
      he: 'פעולות של Bob, לפי מזהה',
    },
    filter: 'actor:usr_bob',
    count: 3,
  },
  {
    question: 'What API keys did',
    translations: {
      de: 'Was API-Schlüssel getan haben',
      fr: 'Ce que les clés d’API ont fait',
      es: 'Lo que hicieron las claves de API',
      'pt-BR': 'O que as chaves de API fizeram',
      it: 'Che cosa hanno fatto le chiavi API',
      nl: 'Wat API-sleutels hebben gedaan',
      ja: 'API キーによる操作',
      'zh-CN': 'API 密钥执行的操作',
      ko: 'API 키가 수행한 작업',
      ar: 'ما قامت به مفاتيح API',
      he: 'מה שמפתחות API עשו',
    },
    filter: 'actor_type:api_key',
    count: 2,
  },
  {
    question: 'What support did as someone else',
    translations: {
      de: 'Was der Support im Namen eines anderen getan hat',
      fr: 'Ce que le support a fait au nom d’un autre utilisateur',
      es: 'Lo que hizo el soporte en nombre de otra persona',
      'pt-BR': 'O que o suporte fez em nome de outra pessoa',
      it: 'Che cosa ha fatto il supporto per conto di un altro utente',
      nl: 'Wat support heeft gedaan namens iemand anders',
      ja: 'サポートが他のユーザーとして行った操作',
      'zh-CN': '支持人员以他人身份执行的操作',
      ko: '지원팀이 다른 사용자로서 수행한 작업',
      ar: 'ما قام به فريق الدعم نيابةً عن مستخدم آخر',
      he: 'מה שהתמיכה עשתה בשם משתמש אחר',
    },
    filter: 'actor_type:impersonation',
    count: 1,
  },
  {
    question: 'Everything that touched Tom',
    translations: {
      de: 'Alles, was Tom betroffen hat',
      fr: 'Tout ce qui a concerné Tom',
      es: 'Todo lo que afectó a Tom',
      'pt-BR': 'Tudo o que afetou o Tom',
      it: 'Tutto ciò che ha riguardato Tom',
      nl: 'Alles wat Tom heeft geraakt',
      ja: 'Tom に関わるものすべて',
      'zh-CN': '所有涉及 Tom 的操作',
      ko: 'Tom과 관련된 모든 항목',
      ar: 'كل ما مسّ Tom',
      he: 'כל מה שנגע ב-Tom',
    },
    filter: 'affected_user:tom@acme.test',
    count: 6,
  },
  {
    question: 'Everything on API keys',
    translations: {
      de: 'Alles zu API-Schlüsseln',
      fr: 'Tout ce qui concerne les clés d’API',
      es: 'Todo sobre las claves de API',
      'pt-BR': 'Tudo sobre as chaves de API',
      it: 'Tutto sulle chiavi API',
      nl: 'Alles over API-sleutels',
      ja: 'API キーに関するものすべて',
      'zh-CN': '所有与 API 密钥相关的操作',
      ko: 'API 키 관련 모든 항목',
      ar: 'كل ما يتعلق بمفاتيح API',
      he: 'כל מה שקשור למפתחות API',
    },
    filter: 'target:api_key',
    count: 2,
  },
  {
    question: 'Everything on one key',
    translations: {
      de: 'Alles zu einem Schlüssel',
      fr: 'Tout ce qui concerne une clé',
      es: 'Todo sobre una clave',
      'pt-BR': 'Tudo sobre uma chave',
      it: 'Tutto su una chiave',
      nl: 'Alles over één sleutel',
      ja: '1 つのキーに関するものすべて',
      'zh-CN': '所有与某个密钥相关的操作',
      ko: '키 하나에 관한 모든 항목',
      ar: 'كل ما يتعلق بمفتاح واحد',
      he: 'כל מה שקשור למפתח אחד',
    },
    filter: 'target:key_ci',
    count: 1,
  },
  {
    question: 'Every change to seats',
    translations: {
      de: 'Jede Änderung an Lizenzplätzen',
      fr: 'Chaque modification des sièges',
      es: 'Cada cambio en los puestos',
      'pt-BR': 'Cada alteração nas licenças',
      it: 'Ogni modifica ai posti',
      nl: 'Elke wijziging van seats',
      ja: 'シート数の変更すべて',
      'zh-CN': '对席位的每一次变更',
      ko: '시트 변경 전체',
      ar: 'كل تغيير في المقاعد',
      he: 'כל שינוי במושבים',
    },
    filter: 'changed:seats',
    count: 2,
  },
  {
    question: 'Every role change',
    translations: {
      de: 'Jede Rollenänderung',
      fr: 'Chaque changement de rôle',
      es: 'Cada cambio de rol',
      'pt-BR': 'Cada mudança de função',
      it: 'Ogni cambio di ruolo',
      nl: 'Elke rolwijziging',
      ja: 'ロール変更すべて',
      'zh-CN': '每一次角色变更',
      ko: '역할 변경 전체',
      ar: 'كل تغيير في الدور',
      he: 'כל שינוי תפקיד',
    },
    filter: 'changed:role',
    count: 3,
  },
  {
    question: 'Everything from Germany',
    translations: {
      de: 'Alles aus Deutschland',
      fr: 'Tout ce qui vient d’Allemagne',
      es: 'Todo lo que proviene de Alemania',
      'pt-BR': 'Tudo o que veio da Alemanha',
      it: 'Tutto ciò che proviene dalla Germania',
      nl: 'Alles uit Duitsland',
      ja: 'ドイツからのものすべて',
      'zh-CN': '来自德国的所有操作',
      ko: '독일에서 발생한 모든 항목',
      ar: 'كل ما جاء من ألمانيا',
      he: 'כל מה שהגיע מגרמניה',
    },
    filter: 'country:DE',
    count: 3,
  },
  {
    question: 'Everything in one request',
    translations: {
      de: 'Alles in einer Anfrage',
      fr: 'Tout ce qui s’est passé dans une requête',
      es: 'Todo en una solicitud',
      'pt-BR': 'Tudo em uma requisição',
      it: 'Tutto in una richiesta',
      nl: 'Alles binnen één verzoek',
      ja: '1 つのリクエスト内のものすべて',
      'zh-CN': '同一请求中的所有操作',
      ko: '하나의 요청 안의 모든 항목',
      ar: 'كل ما حدث في طلب واحد',
      he: 'כל מה שקרה בבקשה אחת',
    },
    filter: 'request_id:r9',
    count: 2,
  },
  {
    question: 'March',
    translations: {
      de: 'März',
      fr: 'Mars',
      es: 'Marzo',
      'pt-BR': 'Março',
      it: 'Marzo',
      nl: 'Maart',
      ja: '3月',
      'zh-CN': '3 月',
      ko: '3월',
      ar: 'مارس',
      he: 'מרץ',
    },
    filter: 'created:2026-03',
    count: 7,
  },
  {
    question: 'Mid-February to the start of March',
    translations: {
      de: 'Mitte Februar bis Anfang März',
      fr: 'De la mi-février au début de mars',
      es: 'De mediados de febrero a principios de marzo',
      'pt-BR': 'De meados de fevereiro ao início de março',
      it: 'Da metà febbraio all’inizio di marzo',
      nl: 'Van half februari tot begin maart',
      ja: '2月中旬から3月初めまで',
      'zh-CN': '2 月中旬至 3 月初',
      ko: '2월 중순부터 3월 초까지',
      ar: 'من منتصف فبراير إلى بداية مارس',
      he: 'מאמצע פברואר ועד תחילת מרץ',
    },
    filter: 'created:2026-02-10..2026-03-01',
    count: 4,
  },
  {
    question: 'April',
    translations: {
      de: 'April',
      fr: 'Avril',
      es: 'Abril',
      'pt-BR': 'Abril',
      it: 'Aprile',
      nl: 'April',
      ja: '4月',
      'zh-CN': '4 月',
      ko: '4월',
      ar: 'أبريل',
      he: 'אפריל',
    },
    filter: 'created:2026-04',
    count: 3,
  },
  {
    question: 'Exports and key revocations',
    translations: {
      de: 'Exporte und Schlüsselwiderrufe',
      fr: 'Exports et révocations de clés',
      es: 'Exportaciones y revocaciones de claves',
      'pt-BR': 'Exportações e revogações de chaves',
      it: 'Esportazioni e revoche di chiavi',
      nl: 'Exports en intrekkingen van sleutels',
      ja: 'エクスポートとキーの失効',
      'zh-CN': '导出与密钥吊销',
      ko: '내보내기 및 키 폐기',
      ar: 'عمليات التصدير وإلغاء المفاتيح',
      he: 'ייצואים וביטולי מפתחות',
    },
    filter: 'action:data.* action:api_key.*',
    count: 5,
  },
  {
    question: 'Refused, from Germany, on one day',
    translations: {
      de: 'Verweigert, aus Deutschland, an einem Tag',
      fr: 'Refusé, depuis l’Allemagne, en un jour',
      es: 'Denegado, desde Alemania, en un día',
      'pt-BR': 'Negado, da Alemanha, em um dia',
      it: 'Negato, dalla Germania, in un giorno',
      nl: 'Geweigerd, uit Duitsland, op één dag',
      ja: '拒否、ドイツから、1日分',
      'zh-CN': '被拒绝、来自德国、某一天',
      ko: '거부됨, 독일에서, 하루 동안',
      ar: 'مرفوض، من ألمانيا، في يوم واحد',
      he: 'נדחה, מגרמניה, ביום אחד',
    },
    filter: 'outcome:denied country:DE created:2026-03-10',
    count: 1,
  },
  {
    question: 'Someone with no entries',
    translations: {
      de: 'Jemand ohne Einträge',
      fr: 'Quelqu’un sans entrées',
      es: 'Alguien sin registros',
      'pt-BR': 'Alguém sem registros',
      it: 'Qualcuno senza voci',
      nl: 'Iemand zonder vermeldingen',
      ja: 'エントリのない人',
      'zh-CN': '没有任何条目的人员',
      ko: '항목이 없는 사람',
      ar: 'شخص ليس لديه أي سجلات',
      he: 'אדם ללא רשומות',
    },
    filter: 'actor:nobody@acme.test',
    count: 0,
  },
];

export const FIXTURE_SIZE = 16;
