import type { FilterProblem } from '~/errors.ts';

/** One text per `FilterProblem` code. */
export interface FilterErrorText {
  /** A word with no `key:`: there is no free-text search. */
  notAFilter(token: string): string;
  unknownKey(key: string): string;
  noValue(key: string): string;
  controlCharacters(key: string): string;
  /** A value its key does not take, such as `country:ghana`. Keyed by the filter key. */
  badValue: {
    sealed(value: string): string;
    actor_type(value: string): string;
    outcome(value: string): string;
    country(value: string): string;
    action(value: string): string;
    created(value: string): string;
  };
  /** A `created:` range that ends before it starts. */
  emptyRange(from: string, to: string): string;
  unclosedQuote: string;
}

/**
 * Why a filter does not parse, in the language of `text`, such as `FILTER_ERROR_TEXTS.de`.
 * Defaults to English.
 */
export function filterErrorText(
  problem: FilterProblem,
  text: FilterErrorText = FILTER_ERROR_TEXTS.en,
): string {
  switch (problem.code) {
    case 'notAFilter':
      return text.notAFilter(problem.token);

    case 'unknownKey':
      return text.unknownKey(problem.key);

    case 'noValue':
      return text.noValue(problem.key);

    case 'controlCharacters':
      return text.controlCharacters(problem.key);

    case 'badValue':
      return text.badValue[problem.key](problem.value);

    case 'emptyRange':
      return text.emptyRange(problem.from, problem.to);

    case 'unclosedQuote':
      return text.unclosedQuote;
  }
}

/** The filter error texts in the 12 languages of the event catalog. */
export const FILTER_ERROR_TEXTS = {
  en: {
    notAFilter: (token) =>
      `"${token}" is not a filter. There is no free-text search: use key:value, like actor:ada@example.com`,
    unknownKey: (key) => `There is no "${key}:" filter`,
    noValue: (key) => `${key}: needs a value`,
    controlCharacters: (key) => `${key}: values cannot hold control characters`,
    badValue: {
      sealed: (value) => `sealed: is true or false, not "${value}"`,
      actor_type: (value) =>
        `actor_type: is user, api_key, system, agent, impersonation or anonymous, not "${value}"`,
      outcome: (value) => `outcome: is allowed or denied, not "${value}"`,
      country: (value) => `country: is two capital letters, like GH, not "${value}"`,
      action: (value) =>
        `action: is an action like member.role_updated, or a category like member.*, not "${value}"`,
      created: (value) =>
        `created: takes 2026, 2026-03, 2026-03-12, a time, a range like a..b, or >=a, not "${value}"`,
    },
    emptyRange: () => 'created: the range ends before it starts',
    unclosedQuote: 'A quoted value is not closed',
  },
  de: {
    notAFilter: (token) =>
      `„${token}“ ist kein Filter. Es gibt keine Freitextsuche, nur key:value, zum Beispiel actor:ada@example.com`,
    unknownKey: (key) => `Es gibt keinen Filter „${key}:“`,
    noValue: (key) => `${key}: braucht einen Wert`,
    controlCharacters: (key) => `${key}: Werte dürfen keine Steuerzeichen enthalten`,
    badValue: {
      sealed: (value) => `sealed: ist true oder false, nicht „${value}“`,
      actor_type: (value) =>
        `actor_type: ist user, api_key, system, agent, impersonation oder anonymous, nicht „${value}“`,
      outcome: (value) => `outcome: ist allowed oder denied, nicht „${value}“`,
      country: (value) => `country: sind zwei Großbuchstaben, zum Beispiel GH, nicht „${value}“`,
      action: (value) =>
        `action: ist eine Aktion wie member.role_updated oder eine Kategorie wie member.*, nicht „${value}“`,
      created: (value) =>
        `created: erwartet 2026, 2026-03, 2026-03-12, eine Uhrzeit, einen Bereich wie a..b oder >=a, nicht „${value}“`,
    },
    emptyRange: () => 'created: Der Bereich endet, bevor er beginnt',
    unclosedQuote: 'Ein Wert in Anführungszeichen ist nicht geschlossen',
  },
  fr: {
    notAFilter: (token) =>
      `« ${token} » n’est pas un filtre. Il n’y a pas de recherche en texte libre : utilisez key:value, par exemple actor:ada@example.com`,
    unknownKey: (key) => `Il n’existe pas de filtre « ${key}: »`,
    noValue: (key) => `${key}: attend une valeur`,
    controlCharacters: (key) =>
      `${key}: les valeurs ne peuvent pas contenir de caractères de contrôle`,
    badValue: {
      sealed: (value) => `sealed: vaut true ou false, pas « ${value} »`,
      actor_type: (value) =>
        `actor_type: vaut user, api_key, system, agent, impersonation ou anonymous, pas « ${value} »`,
      outcome: (value) => `outcome: vaut allowed ou denied, pas « ${value} »`,
      country: (value) => `country: s’écrit avec deux majuscules, comme GH, pas « ${value} »`,
      action: (value) =>
        `action: est une action comme member.role_updated, ou une catégorie comme member.*, pas « ${value} »`,
      created: (value) =>
        `created: accepte 2026, 2026-03, 2026-03-12, une heure, une plage comme a..b, ou >=a, pas « ${value} »`,
    },
    emptyRange: () => 'created: la plage se termine avant de commencer',
    unclosedQuote: 'Une valeur entre guillemets n’est pas fermée',
  },
  es: {
    notAFilter: (token) =>
      `"${token}" no es un filtro. No hay búsqueda de texto libre: usa key:value, por ejemplo actor:ada@example.com`,
    unknownKey: (key) => `No existe el filtro "${key}:"`,
    noValue: (key) => `${key}: necesita un valor`,
    controlCharacters: (key) => `${key}: los valores no pueden contener caracteres de control`,
    badValue: {
      sealed: (value) => `sealed: es true o false, no "${value}"`,
      actor_type: (value) =>
        `actor_type: es user, api_key, system, agent, impersonation o anonymous, no "${value}"`,
      outcome: (value) => `outcome: es allowed o denied, no "${value}"`,
      country: (value) => `country: son dos letras mayúsculas, como GH, no "${value}"`,
      action: (value) =>
        `action: es una acción como member.role_updated, o una categoría como member.*, no "${value}"`,
      created: (value) =>
        `created: acepta 2026, 2026-03, 2026-03-12, una hora, un rango como a..b, o >=a, no "${value}"`,
    },
    emptyRange: () => 'created: el rango termina antes de empezar',
    unclosedQuote: 'Un valor entre comillas no está cerrado',
  },
  'pt-BR': {
    notAFilter: (token) =>
      `"${token}" não é um filtro. Não há busca de texto livre: use key:value, por exemplo actor:ada@example.com`,
    unknownKey: (key) => `Não existe o filtro "${key}:"`,
    noValue: (key) => `${key}: precisa de um valor`,
    controlCharacters: (key) => `${key}: os valores não podem conter caracteres de controle`,
    badValue: {
      sealed: (value) => `sealed: é true ou false, não "${value}"`,
      actor_type: (value) =>
        `actor_type: é user, api_key, system, agent, impersonation ou anonymous, não "${value}"`,
      outcome: (value) => `outcome: é allowed ou denied, não "${value}"`,
      country: (value) => `country: são duas letras maiúsculas, como GH, não "${value}"`,
      action: (value) =>
        `action: é uma ação como member.role_updated, ou uma categoria como member.*, não "${value}"`,
      created: (value) =>
        `created: aceita 2026, 2026-03, 2026-03-12, um horário, um intervalo como a..b, ou >=a, não "${value}"`,
    },
    emptyRange: () => 'created: o intervalo termina antes de começar',
    unclosedQuote: 'Um valor entre aspas não foi fechado',
  },
  ja: {
    notAFilter: (token) =>
      `「${token}」はフィルターではありません。フリーテキスト検索はありません。key:value の形式で入力してください（例: actor:ada@example.com）`,
    unknownKey: (key) => `「${key}:」というフィルターはありません`,
    noValue: (key) => `${key}: には値が必要です`,
    controlCharacters: (key) => `${key}: の値には制御文字を含められません`,
    badValue: {
      sealed: (value) =>
        `sealed: には true または false を指定できます。「${value}」は指定できません`,
      actor_type: (value) =>
        `actor_type: には user、api_key、system、agent、impersonation、anonymous のいずれかを指定できます。「${value}」は指定できません`,
      outcome: (value) =>
        `outcome: には allowed または denied を指定できます。「${value}」は指定できません`,
      country: (value) =>
        `country: には GH のような大文字2文字を指定します。「${value}」は指定できません`,
      action: (value) =>
        `action: には member.role_updated のようなアクション、または member.* のようなカテゴリを指定します。「${value}」は指定できません`,
      created: (value) =>
        `created: には 2026、2026-03、2026-03-12、時刻、a..b のような範囲、または >=a を指定できます。「${value}」は指定できません`,
    },
    emptyRange: () => 'created: 範囲の終わりが始まりより前になっています',
    unclosedQuote: '引用符で囲んだ値が閉じられていません',
  },
  'zh-CN': {
    notAFilter: (token) =>
      `“${token}”不是筛选条件。不支持自由文本搜索，请使用 key:value，例如 actor:ada@example.com`,
    unknownKey: (key) => `没有“${key}:”这个筛选条件`,
    noValue: (key) => `${key}: 需要一个值`,
    controlCharacters: (key) => `${key}: 的值不能包含控制字符`,
    badValue: {
      sealed: (value) => `sealed: 的值是 true 或 false，不是“${value}”`,
      actor_type: (value) =>
        `actor_type: 的值是 user、api_key、system、agent、impersonation 或 anonymous，不是“${value}”`,
      outcome: (value) => `outcome: 的值是 allowed 或 denied，不是“${value}”`,
      country: (value) => `country: 的值是两个大写字母，例如 GH，不是“${value}”`,
      action: (value) =>
        `action: 的值是 member.role_updated 这样的操作，或 member.* 这样的类别，不是“${value}”`,
      created: (value) =>
        `created: 可使用 2026、2026-03、2026-03-12、某个时间、a..b 这样的范围或 >=a，不能使用“${value}”`,
    },
    emptyRange: () => 'created: 范围的结束早于开始',
    unclosedQuote: '带引号的值没有闭合',
  },
  it: {
    notAFilter: (token) =>
      `"${token}" non è un filtro. Non c'è la ricerca a testo libero: usa key:value, ad esempio actor:ada@example.com`,
    unknownKey: (key) => `Non esiste il filtro "${key}:"`,
    noValue: (key) => `${key}: richiede un valore`,
    controlCharacters: (key) => `${key}: i valori non possono contenere caratteri di controllo`,
    badValue: {
      sealed: (value) => `sealed: è true o false, non "${value}"`,
      actor_type: (value) =>
        `actor_type: è user, api_key, system, agent, impersonation o anonymous, non "${value}"`,
      outcome: (value) => `outcome: è allowed o denied, non "${value}"`,
      country: (value) => `country: sono due lettere maiuscole, come GH, non "${value}"`,
      action: (value) =>
        `action: è un'azione come member.role_updated, o una categoria come member.*, non "${value}"`,
      created: (value) =>
        `created: accetta 2026, 2026-03, 2026-03-12, un orario, un intervallo come a..b, oppure >=a, non "${value}"`,
    },
    emptyRange: () => "created: l'intervallo finisce prima di iniziare",
    unclosedQuote: 'Un valore tra virgolette non è chiuso',
  },
  nl: {
    notAFilter: (token) =>
      `"${token}" is geen filter. Er is geen zoekopdracht met vrije tekst: gebruik key:value, bijvoorbeeld actor:ada@example.com`,
    unknownKey: (key) => `Er is geen filter "${key}:"`,
    noValue: (key) => `${key}: heeft een waarde nodig`,
    controlCharacters: (key) => `${key}: waarden mogen geen besturingstekens bevatten`,
    badValue: {
      sealed: (value) => `sealed: is true of false, niet "${value}"`,
      actor_type: (value) =>
        `actor_type: is user, api_key, system, agent, impersonation of anonymous, niet "${value}"`,
      outcome: (value) => `outcome: is allowed of denied, niet "${value}"`,
      country: (value) => `country: is twee hoofdletters, zoals GH, niet "${value}"`,
      action: (value) =>
        `action: is een actie zoals member.role_updated, of een categorie zoals member.*, niet "${value}"`,
      created: (value) =>
        `created: accepteert 2026, 2026-03, 2026-03-12, een tijd, een bereik zoals a..b, of >=a, niet "${value}"`,
    },
    emptyRange: () => 'created: het bereik eindigt voordat het begint',
    unclosedQuote: 'Een waarde tussen aanhalingstekens is niet gesloten',
  },
  ko: {
    notAFilter: (token) =>
      `"${token}"은(는) 필터가 아닙니다. 자유 텍스트 검색은 없습니다. key:value 형식을 사용하세요. 예: actor:ada@example.com`,
    unknownKey: (key) => `"${key}:" 필터는 없습니다`,
    noValue: (key) => `${key}: 에는 값이 필요합니다`,
    controlCharacters: (key) => `${key}: 값에는 제어 문자를 넣을 수 없습니다`,
    badValue: {
      sealed: (value) =>
        `sealed: 에는 true 또는 false만 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
      actor_type: (value) =>
        `actor_type: 에는 user, api_key, system, agent, impersonation, anonymous 중 하나만 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
      outcome: (value) =>
        `outcome: 에는 allowed 또는 denied만 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
      country: (value) =>
        `country: 에는 GH처럼 대문자 두 글자를 써야 합니다. "${value}"은(는) 쓸 수 없습니다`,
      action: (value) =>
        `action: 에는 member.role_updated 같은 액션이나 member.* 같은 카테고리를 써야 합니다. "${value}"은(는) 쓸 수 없습니다`,
      created: (value) =>
        `created: 에는 2026, 2026-03, 2026-03-12, 시간, a..b 같은 범위, 또는 >=a를 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
    },
    emptyRange: () => 'created: 범위가 시작하기 전에 끝납니다',
    unclosedQuote: '따옴표로 묶은 값이 닫히지 않았습니다',
  },
  ar: {
    notAFilter: (token) =>
      `"${token}" ليس عامل تصفية. لا يوجد بحث بنص حر، استخدم الصيغة key:value، مثل actor:ada@example.com`,
    unknownKey: (key) => `لا يوجد عامل تصفية باسم "${key}:"`,
    noValue: (key) => `${key}: يحتاج إلى قيمة`,
    controlCharacters: (key) => `${key}: لا يمكن أن تحتوي القيم على أحرف تحكم`,
    badValue: {
      sealed: (value) => `sealed: قيمته true أو false، وليست "${value}"`,
      actor_type: (value) =>
        `actor_type: قيمته user أو api_key أو system أو agent أو impersonation أو anonymous، وليست "${value}"`,
      outcome: (value) => `outcome: قيمته allowed أو denied، وليست "${value}"`,
      country: (value) => `country: قيمته حرفان كبيران، مثل GH، وليست "${value}"`,
      action: (value) =>
        `action: قيمته إجراء مثل member.role_updated، أو فئة مثل member.*، وليست "${value}"`,
      created: (value) =>
        `created: يقبل 2026 أو 2026-03 أو 2026-03-12 أو وقتًا أو نطاقًا مثل a..b أو >=a، ولا يقبل "${value}"`,
    },
    emptyRange: () => 'created: ينتهي النطاق قبل أن يبدأ',
    unclosedQuote: 'قيمة بين علامتي اقتباس غير مغلقة',
  },
  he: {
    notAFilter: (token) =>
      `"${token}" אינו מסנן. אין חיפוש בטקסט חופשי, יש להשתמש בצורה key:value, למשל actor:ada@example.com`,
    unknownKey: (key) => `אין מסנן בשם "${key}:"`,
    noValue: (key) => `${key}: דורש ערך`,
    controlCharacters: (key) => `${key}: ערכים לא יכולים להכיל תווי בקרה`,
    badValue: {
      sealed: (value) => `sealed: הערך הוא true או false, ולא "${value}"`,
      actor_type: (value) =>
        `actor_type: הערך הוא user, api_key, system, agent, impersonation או anonymous, ולא "${value}"`,
      outcome: (value) => `outcome: הערך הוא allowed או denied, ולא "${value}"`,
      country: (value) => `country: הערך הוא שתי אותיות גדולות, כמו GH, ולא "${value}"`,
      action: (value) =>
        `action: הערך הוא פעולה כמו member.role_updated, או קטגוריה כמו member.*, ולא "${value}"`,
      created: (value) =>
        `created: מקבל 2026, 2026-03, 2026-03-12, שעה, טווח כמו a..b, או >=a, ולא "${value}"`,
    },
    emptyRange: () => 'created: הטווח מסתיים לפני שהוא מתחיל',
    unclosedQuote: 'ערך במרכאות לא נסגר',
  },
} satisfies Record<string, FilterErrorText>;
