/**
 * A workspace (or organization, or team) and its settings. The target is the workspace, named
 * as it is called now.
 *
 * `workspace.settings_updated` accepts any object, since every app has its own settings: it
 * stores every field it is given and marks none of them. Copy it and declare your settings,
 * with markers on any that hold personal data or secrets (a webhook URL with a token, say).
 */
import * as v from 'valibot';
import { defineEvent, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const WorkspaceCreated = defineEvent('workspace.created', {
  target: 'workspace',
  label: {
    en: 'Workspace created',
    de: 'Workspace erstellt',
    fr: 'Espace de travail créé',
    es: 'Espacio de trabajo creado',
    'pt-BR': 'Espaço de trabalho criado',
    ja: 'ワークスペース作成',
    'zh-CN': '工作区已创建',
    it: 'Spazio di lavoro creato',
    nl: 'Werkruimte aangemaakt',
    ko: '워크스페이스 생성됨',
    ar: 'تم إنشاء مساحة العمل',
    he: 'סביבת עבודה נוצרה',
  },
  describe: {
    en: (e) => d`${e.actor} created the workspace ${e.target}`,
    de: (e) => d`${e.actor} hat den Workspace ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé l'espace de travail ${e.target}`,
    es: (e) => d`${e.actor} creó el espacio de trabajo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} criou o espaço de trabalho ${e.target}`,
    ja: (e) => d`${e.actor}がワークスペース${e.target}を作成しました`,
    'zh-CN': (e) => d`${e.actor}创建了工作区 ${e.target}`,
    it: (e) => d`${e.actor} ha creato lo spazio di lavoro ${e.target}`,
    nl: (e) => d`${e.actor} heeft de werkruimte ${e.target} aangemaakt`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 워크스페이스를 생성했습니다`,
    ar: (e) => d`أُنشئت مساحة العمل ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`סביבת העבודה ${e.target} נוצרה על ידי ${e.actor}`,
  },
});

export const WorkspaceRenamed = defineEvent('workspace.renamed', {
  target: 'workspace',
  changes: v.object({ name: v.string() }),
  label: {
    en: 'Workspace renamed',
    de: 'Workspace umbenannt',
    fr: 'Espace de travail renommé',
    es: 'Espacio de trabajo renombrado',
    'pt-BR': 'Espaço de trabalho renomeado',
    ja: 'ワークスペース名変更',
    'zh-CN': '工作区已重命名',
    it: 'Spazio di lavoro rinominato',
    nl: 'Werkruimte hernoemd',
    ko: '워크스페이스 이름 변경됨',
    ar: 'تمت إعادة تسمية مساحة العمل',
    he: 'שם סביבת העבודה שונה',
  },
  describe: {
    en: (e) => d`${e.actor} renamed the workspace to ${e.changes?.after?.name}`,
    de: (e) => d`${e.actor} hat den Workspace in ${e.changes?.after?.name} umbenannt`,
    fr: (e) => d`${e.actor} a renommé l'espace de travail en ${e.changes?.after?.name}`,
    es: (e) => d`${e.actor} cambió el nombre del espacio de trabajo a ${e.changes?.after?.name}`,
    'pt-BR': (e) => d`${e.actor} renomeou o espaço de trabalho para ${e.changes?.after?.name}`,
    ja: (e) => d`${e.actor}がワークスペース名を${e.changes?.after?.name}に変更しました`,
    'zh-CN': (e) => d`${e.actor}将工作区重命名为 ${e.changes?.after?.name} 了`,
    it: (e) => d`${e.actor} ha rinominato lo spazio di lavoro in ${e.changes?.after?.name}`,
    nl: (e) => d`${e.actor} heeft de werkruimte hernoemd naar ${e.changes?.after?.name}`,
    ko: (e) => d`${e.actor}이(가) 워크스페이스 이름을 변경했습니다: ${e.changes?.after?.name}`,
    ar: (e) => d`أُعيدت تسمية مساحة العمل إلى ${e.changes?.after?.name} بواسطة ${e.actor}`,
    he: (e) => d`שם סביבת העבודה שונה ל-${e.changes?.after?.name} על ידי ${e.actor}`,
  },
});

/** The affected user is the new owner; `ownerId` goes from the old owner's id to theirs. */
export const WorkspaceOwnerTransferred = defineEvent('workspace.owner_transferred', {
  target: 'workspace',
  affectedUser: 'required',
  changes: v.object({ ownerId: v.string() }),
  label: {
    en: 'Ownership transferred',
    de: 'Eigentum übertragen',
    fr: 'Propriété transférée',
    es: 'Propiedad transferida',
    'pt-BR': 'Propriedade transferida',
    ja: '所有権移転',
    'zh-CN': '所有权已转移',
    it: 'Proprietà trasferita',
    nl: 'Eigendom overgedragen',
    ko: '소유권 이전됨',
    ar: 'تم نقل الملكية',
    he: 'הבעלות הועברה',
  },
  describe: {
    en: (e) => d`${e.actor} transferred the workspace ${e.target} to ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat den Workspace ${e.target} an ${e.affectedUser} übertragen`,
    fr: (e) => d`${e.actor} a transféré l'espace de travail ${e.target} à ${e.affectedUser}`,
    es: (e) => d`${e.actor} transfirió el espacio de trabajo ${e.target} a ${e.affectedUser}`,
    'pt-BR': (e) =>
      d`${e.actor} transferiu o espaço de trabalho ${e.target} para ${e.affectedUser}`,
    ja: (e) => d`${e.actor}がワークスペース${e.target}を${e.affectedUser}に移管しました`,
    'zh-CN': (e) => d`${e.actor}将工作区 ${e.target} 转移给了${e.affectedUser}`,
    it: (e) => d`${e.actor} ha trasferito lo spazio di lavoro ${e.target} a ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft de werkruimte ${e.target} overgedragen aan ${e.affectedUser}`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 워크스페이스를 ${e.affectedUser}에게 이전했습니다`,
    ar: (e) => d`نُقلت ملكية مساحة العمل ${e.target} إلى ${e.affectedUser} بواسطة ${e.actor}`,
    he: (e) => d`הבעלות על סביבת העבודה ${e.target} הועברה אל ${e.affectedUser} על ידי ${e.actor}`,
  },
});

export const WorkspaceSettingsUpdated = defineEvent('workspace.settings_updated', {
  target: 'workspace',
  changes: v.record(v.string(), v.unknown()),
  label: {
    en: 'Workspace settings changed',
    de: 'Workspace-Einstellungen geändert',
    fr: "Paramètres de l'espace de travail modifiés",
    es: 'Ajustes del espacio de trabajo modificados',
    'pt-BR': 'Configurações do espaço de trabalho alteradas',
    ja: 'ワークスペース設定変更',
    'zh-CN': '工作区设置已更改',
    it: 'Impostazioni dello spazio di lavoro modificate',
    nl: 'Werkruimte-instellingen gewijzigd',
    ko: '워크스페이스 설정 변경됨',
    ar: 'تم تغيير إعدادات مساحة العمل',
    he: 'הגדרות סביבת העבודה שונו',
  },
  describe: {
    en: (e) => d`${e.actor} changed the settings of the workspace ${e.target}`,
    de: (e) => d`${e.actor} hat die Einstellungen des Workspaces ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié les paramètres de l'espace de travail ${e.target}`,
    es: (e) => d`${e.actor} modificó los ajustes del espacio de trabajo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou as configurações do espaço de trabalho ${e.target}`,
    ja: (e) => d`${e.actor}がワークスペース${e.target}の設定を変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了工作区 ${e.target} 的设置`,
    it: (e) => d`${e.actor} ha modificato le impostazioni dello spazio di lavoro ${e.target}`,
    nl: (e) => d`${e.actor} heeft de instellingen van de werkruimte ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 워크스페이스의 설정을 변경했습니다`,
    ar: (e) => d`غُيّرت إعدادات مساحة العمل ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`הגדרות סביבת העבודה ${e.target} שונו על ידי ${e.actor}`,
  },
});

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
export const WorkspaceDeleted = defineEvent('workspace.deleted', {
  target: 'workspace',
  metadata: v.object({ reason: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  label: {
    en: 'Workspace deleted',
    de: 'Workspace gelöscht',
    fr: 'Espace de travail supprimé',
    es: 'Espacio de trabajo eliminado',
    'pt-BR': 'Espaço de trabalho excluído',
    ja: 'ワークスペース削除',
    'zh-CN': '工作区已删除',
    it: 'Spazio di lavoro eliminato',
    nl: 'Werkruimte verwijderd',
    ko: '워크스페이스 삭제됨',
    ar: 'تم حذف مساحة العمل',
    he: 'סביבת עבודה נמחקה',
  },
  describe: {
    en: (e) => d`${e.actor} deleted the workspace ${e.target}`,
    de: (e) => d`${e.actor} hat den Workspace ${e.target} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé l'espace de travail ${e.target}`,
    es: (e) => d`${e.actor} eliminó el espacio de trabajo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} excluiu o espaço de trabalho ${e.target}`,
    ja: (e) => d`${e.actor}がワークスペース${e.target}を削除しました`,
    'zh-CN': (e) => d`${e.actor}删除了工作区 ${e.target}`,
    it: (e) => d`${e.actor} ha eliminato lo spazio di lavoro ${e.target}`,
    nl: (e) => d`${e.actor} heeft de werkruimte ${e.target} verwijderd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 워크스페이스를 삭제했습니다`,
    ar: (e) => d`حُذفت مساحة العمل ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`סביבת העבודה ${e.target} נמחקה על ידי ${e.actor}`,
  },
});
