/**
 * AI agents: what they called, and how they were connected. An agent is an actor of type
 * `agent`, acting for a person.
 *
 * `agent.tool_called` is one entry per tool call, with the outcome, the time it took and the
 * argument names. Argument values are left out unless the call keeps them. A refused call is
 * a denial with a reason. Entries the call's own code writes, such as a change to a document,
 * carry the same `callId`, so `call:<id>` finds the call and everything it did.
 *
 * `agent.tool_read` is the same for tools that only read. It coalesces: past 10 an hour by one
 * agent for one person and one tool, only a count is kept. The count is written when
 * `audit.deliver()` runs.
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

const ToolOutcome = v.picklist([
  'succeeded',
  'tool_error',
  'input_required',
  'awaiting_approval',
  'protocol_error',
  'timeout',
  'cancelled',
]);

const Approval = v.object({
  decision: v.picklist(['approved', 'denied']),
  by: v.nullable(v.object({ id: v.string() })),
  at: v.string(),
  via: v.picklist(['app', 'policy', 'mcp_elicitation']),
  approvalId: v.optional(v.string()),
  reason: v.optional(v.string()),
});

/** `outcome` is left out for a refused call: the entry's own outcome is `denied`. */
const ToolCall = v.object({
  tool: v.optional(v.string()),
  /** The SDK's own id for the call, such as the AI SDK's `toolCallId`. Not the entry's `callId`. */
  toolCallId: v.optional(v.string()),
  action: v.optional(v.string()),
  arguments: v.record(v.string(), v.unknown()),
  maskedArguments: v.array(v.string()),
  /** Kept arguments whose value could not be stored: they are masked, and named here. */
  invalidArguments: v.optional(v.array(v.string())),
  outcome: v.optional(ToolOutcome),
  durationMs: v.optional(v.number()),
  errorCode: v.optional(v.union([v.number(), v.string()])),
  error: v.optional(v.string()),
  approval: v.optional(Approval),
  readOnly: v.boolean(),
  model: v.optional(v.string()),
  session: v.optional(v.string()),
  clientId: v.optional(v.string()),
});

const TOOL_PRIVACY = {
  'metadata.arguments': sensitive(),
  'metadata.error': sensitive(),
  'metadata.approval.reason': sensitive(),
} as const;

/** Log it with `auditToolCall()`, which fills in everything. */
export const AgentToolCalled = defineEvent('agent.tool_called', {
  standalone: true,
  metadata: ToolCall,
  privacy: TOOL_PRIVACY,
  label: {
    en: 'Agent tool called',
    de: 'Agent-Tool aufgerufen',
    fr: "Outil d'agent appelé",
    es: 'Herramienta de agente llamada',
    'pt-BR': 'Ferramenta do agente chamada',
    ja: 'エージェントのツール呼び出し',
    'zh-CN': '代理工具已调用',
    it: "Strumento dell'agente chiamato",
    nl: 'Agenttool aangeroepen',
    ko: '에이전트 도구 호출됨',
    ar: 'تم استدعاء أداة الوكيل',
    he: 'כלי של סוכן הופעל',
  },
  describe: {
    en: (e) => d`${e.actor} called the tool ${e.metadata.tool}`,
    de: (e) => d`${e.actor} hat das Tool ${e.metadata.tool} aufgerufen`,
    fr: (e) => d`${e.actor} a appelé l'outil ${e.metadata.tool}`,
    es: (e) => d`${e.actor} llamó a la herramienta ${e.metadata.tool}`,
    'pt-BR': (e) => d`${e.actor} chamou a ferramenta ${e.metadata.tool}`,
    ja: (e) => d`${e.actor}がツール${e.metadata.tool}を呼び出しました`,
    'zh-CN': (e) => d`${e.actor}调用了工具 ${e.metadata.tool}`,
    it: (e) => d`${e.actor} ha chiamato lo strumento ${e.metadata.tool}`,
    nl: (e) => d`${e.actor} heeft de tool ${e.metadata.tool} aangeroepen`,
    ko: (e) => d`${e.actor}이(가) ${e.metadata.tool} 도구를 호출했습니다`,
    ar: (e) => d`استدعى ${e.actor} الأداة ${e.metadata.tool}`,
    he: (e) => d`${e.actor} הפעיל את הכלי ${e.metadata.tool}`,
  },
});

/** Log it with `auditToolCall({ readOnly: true })`. Repeats are counted, not written. */
export const AgentToolRead = defineEvent('agent.tool_read', {
  standalone: true,
  metadata: ToolCall,
  privacy: TOOL_PRIVACY,
  coalesce: {
    key: (e) => [
      e.actor.type === 'agent' ? (e.actor.id ?? e.actor.name) : null,
      e.actor.type === 'agent' ? (e.actor.onBehalfOf?.id ?? null) : null,
      e.metadata.tool ?? null,
    ],
    after: 10,
    window: '1h',
  },
  label: {
    en: 'Agent tool read',
    de: 'Agent-Tool gelesen',
    fr: "Outil d'agent consulté",
    es: 'Herramienta de agente consultada',
    'pt-BR': 'Ferramenta do agente consultada',
    ja: 'エージェントのツール読み取り',
    'zh-CN': '代理工具读取',
    it: "Strumento dell'agente letto",
    nl: 'Agenttool gelezen',
    ko: '에이전트 도구 조회됨',
    ar: 'قراءة بأداة الوكيل',
    he: 'כלי של סוכן נקרא',
  },
  describe: {
    en: (e) => d`${e.actor} read data with the tool ${e.metadata.tool}`,
    de: (e) => d`${e.actor} hat mit dem Tool ${e.metadata.tool} Daten gelesen`,
    fr: (e) => d`${e.actor} a consulté des données avec l'outil ${e.metadata.tool}`,
    es: (e) => d`${e.actor} consultó datos con la herramienta ${e.metadata.tool}`,
    'pt-BR': (e) => d`${e.actor} consultou dados com a ferramenta ${e.metadata.tool}`,
    ja: (e) => d`${e.actor}がツール${e.metadata.tool}でデータを読み取りました`,
    'zh-CN': (e) => d`${e.actor}使用工具 ${e.metadata.tool} 读取了数据`,
    it: (e) => d`${e.actor} ha letto dati con lo strumento ${e.metadata.tool}`,
    nl: (e) => d`${e.actor} heeft gegevens gelezen met de tool ${e.metadata.tool}`,
    ko: (e) => d`${e.actor}이(가) ${e.metadata.tool} 도구로 데이터를 조회했습니다`,
    ar: (e) => d`قرأ ${e.actor} بيانات باستخدام الأداة ${e.metadata.tool}`,
    he: (e) => d`${e.actor} קרא נתונים בעזרת הכלי ${e.metadata.tool}`,
  },
});

/** The agent is the target. `affectedUser` is the person who connected it, when one did. */
export const AgentConnected = defineEvent('agent.connected', {
  target: 'agent',
  affectedUser: 'optional',
  metadata: v.object({
    scopes: v.optional(v.array(v.string())),
    verified: v.optional(v.boolean()),
  }),
  label: {
    en: 'Agent connected',
    de: 'Agent verbunden',
    fr: 'Agent connecté',
    es: 'Agente conectado',
    'pt-BR': 'Agente conectado',
    ja: 'エージェント接続',
    'zh-CN': '代理已连接',
    it: 'Agente connesso',
    nl: 'Agent verbonden',
    ko: '에이전트 연결됨',
    ar: 'تم ربط الوكيل',
    he: 'סוכן חובר',
  },
  describe: {
    en: (e) => d`${e.actor} connected the agent ${e.target}`,
    de: (e) => d`${e.actor} hat den Agenten ${e.target} verbunden`,
    fr: (e) => d`${e.actor} a connecté l'agent ${e.target}`,
    es: (e) => d`${e.actor} conectó al agente ${e.target}`,
    'pt-BR': (e) => d`${e.actor} conectou o agente ${e.target}`,
    ja: (e) => d`${e.actor}がエージェント${e.target}を接続しました`,
    'zh-CN': (e) => d`${e.actor}连接了代理 ${e.target}`,
    it: (e) => d`${e.actor} ha connesso l'agente ${e.target}`,
    nl: (e) => d`${e.actor} heeft de agent ${e.target} verbonden`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 에이전트를 연결했습니다`,
    ar: (e) => d`ربط ${e.actor} الوكيل ${e.target}`,
    he: (e) => d`${e.actor} חיבר את הסוכן ${e.target}`,
  },
});

export const AgentDisconnected = defineEvent('agent.disconnected', {
  target: 'agent',
  affectedUser: 'optional',
  metadata: v.object({ reason: v.optional(v.string()) }),
  label: {
    en: 'Agent disconnected',
    de: 'Agent getrennt',
    fr: 'Agent déconnecté',
    es: 'Agente desconectado',
    'pt-BR': 'Agente desconectado',
    ja: 'エージェント切断',
    'zh-CN': '代理已断开',
    it: 'Agente disconnesso',
    nl: 'Agent losgekoppeld',
    ko: '에이전트 연결 해제됨',
    ar: 'تم فصل الوكيل',
    he: 'סוכן נותק',
  },
  describe: {
    en: (e) => d`${e.actor} disconnected the agent ${e.target}`,
    de: (e) => d`${e.actor} hat den Agenten ${e.target} getrennt`,
    fr: (e) => d`${e.actor} a déconnecté l'agent ${e.target}`,
    es: (e) => d`${e.actor} desconectó al agente ${e.target}`,
    'pt-BR': (e) => d`${e.actor} desconectou o agente ${e.target}`,
    ja: (e) => d`${e.actor}がエージェント${e.target}を切断しました`,
    'zh-CN': (e) => d`${e.actor}断开了代理 ${e.target}`,
    it: (e) => d`${e.actor} ha disconnesso l'agente ${e.target}`,
    nl: (e) => d`${e.actor} heeft de agent ${e.target} losgekoppeld`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 에이전트의 연결을 해제했습니다`,
    ar: (e) => d`فصل ${e.actor} الوكيل ${e.target}`,
    he: (e) => d`${e.actor} ניתק את הסוכן ${e.target}`,
  },
});

export const AgentScopesUpdated = defineEvent('agent.scopes_updated', {
  target: 'agent',
  affectedUser: 'optional',
  changes: v.object({ scopes: v.array(v.string()) }),
  label: {
    en: 'Agent scopes changed',
    de: 'Agent-Berechtigungen geändert',
    fr: "Autorisations de l'agent modifiées",
    es: 'Permisos del agente modificados',
    'pt-BR': 'Permissões do agente alteradas',
    ja: 'エージェントのスコープ変更',
    'zh-CN': '代理权限已更改',
    it: "Autorizzazioni dell'agente modificate",
    nl: 'Machtigingen van agent gewijzigd',
    ko: '에이전트 권한 변경됨',
    ar: 'تم تغيير صلاحيات الوكيل',
    he: 'הרשאות הסוכן שונו',
  },
  describe: {
    en: (e) => d`${e.actor} changed the scopes of the agent ${e.target}`,
    de: (e) => d`${e.actor} hat die Berechtigungen des Agenten ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié les autorisations de l'agent ${e.target}`,
    es: (e) => d`${e.actor} modificó los permisos del agente ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou as permissões do agente ${e.target}`,
    ja: (e) => d`${e.actor}がエージェント${e.target}のスコープを変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了代理 ${e.target} 的权限`,
    it: (e) => d`${e.actor} ha modificato le autorizzazioni dell'agente ${e.target}`,
    nl: (e) => d`${e.actor} heeft de machtigingen van de agent ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 에이전트의 권한을 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} صلاحيات الوكيل ${e.target}`,
    he: (e) => d`${e.actor} שינה את ההרשאות של הסוכן ${e.target}`,
  },
});

/** `tools` is the list of tools the agent may call after the change. */
export const AgentToolsUpdated = defineEvent('agent.tools_updated', {
  target: 'agent',
  affectedUser: 'optional',
  changes: v.object({ tools: v.array(v.string()) }),
  label: {
    en: 'Agent tools changed',
    de: 'Agent-Tools geändert',
    fr: "Outils de l'agent modifiés",
    es: 'Herramientas del agente modificadas',
    'pt-BR': 'Ferramentas do agente alteradas',
    ja: 'エージェントのツール変更',
    'zh-CN': '代理工具已更改',
    it: "Strumenti dell'agente modificati",
    nl: 'Tools van agent gewijzigd',
    ko: '에이전트 도구 변경됨',
    ar: 'تم تغيير أدوات الوكيل',
    he: 'הכלים של הסוכן שונו',
  },
  describe: {
    en: (e) => d`${e.actor} changed the tools of the agent ${e.target}`,
    de: (e) => d`${e.actor} hat die Tools des Agenten ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié les outils de l'agent ${e.target}`,
    es: (e) => d`${e.actor} modificó las herramientas del agente ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou as ferramentas do agente ${e.target}`,
    ja: (e) => d`${e.actor}がエージェント${e.target}のツールを変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了代理 ${e.target} 的工具`,
    it: (e) => d`${e.actor} ha modificato gli strumenti dell'agente ${e.target}`,
    nl: (e) => d`${e.actor} heeft de tools van de agent ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 에이전트의 도구를 변경했습니다`,
    ar: (e) => d`غيّر ${e.actor} أدوات الوكيل ${e.target}`,
    he: (e) => d`${e.actor} שינה את הכלים של הסוכן ${e.target}`,
  },
});
