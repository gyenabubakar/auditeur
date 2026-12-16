/**
 * Roles a workspace defines for itself, and what they allow. The target is the role, by name.
 * `permission` maps a resource to the actions the role may take on it, such as
 * `{ project: ['read', 'update'] }`.
 */
import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const RoleCreated = defineEvent('role.created', {
  target: 'role',
  metadata: v.object({ permission: v.record(v.string(), v.unknown()) }),
  label: {
    en: 'Role created',
    de: 'Rolle erstellt',
    fr: 'Rôle créé',
    es: 'Rol creado',
    'pt-BR': 'Função criada',
    ja: 'ロール作成',
    'zh-CN': '角色已创建',
    it: 'Ruolo creato',
    nl: 'Rol aangemaakt',
    ko: '역할 생성됨',
    ar: 'تم إنشاء الدور',
    he: 'תפקיד נוצר',
  },
  describe: {
    en: (e) => d`${e.actor} created the role ${e.target}`,
    de: (e) => d`${e.actor} hat die Rolle ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé le rôle ${e.target}`,
    es: (e) => d`${e.actor} creó el rol ${e.target}`,
    'pt-BR': (e) => d`${e.actor} criou a função ${e.target}`,
    ja: (e) => d`${e.actor}がロール${e.target}を作成しました`,
    'zh-CN': (e) => d`${e.actor}创建了角色 ${e.target}`,
    it: (e) => d`${e.actor} ha creato il ruolo ${e.target}`,
    nl: (e) => d`${e.actor} heeft de rol ${e.target} aangemaakt`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 역할을 생성했습니다`,
    ar: (e) => d`أُنشئ الدور ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`התפקיד ${e.target} נוצר על ידי ${e.actor}`,
  },
});

export const RoleUpdated = defineEvent('role.updated', {
  target: 'role',
  changes: v.record(v.string(), v.unknown()),
  label: {
    en: 'Role edited',
    de: 'Rolle bearbeitet',
    fr: 'Rôle édité',
    es: 'Rol editado',
    'pt-BR': 'Função editada',
    ja: 'ロール編集',
    'zh-CN': '角色已编辑',
    it: 'Ruolo modificato',
    nl: 'Rol bewerkt',
    ko: '역할 편집됨',
    ar: 'تم تعديل الدور',
    he: 'תפקיד נערך',
  },
  describe: {
    en: (e) => d`${e.actor} changed the role ${e.target}`,
    de: (e) => d`${e.actor} hat die Rolle ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié le rôle ${e.target}`,
    es: (e) => d`${e.actor} modificó el rol ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou a função ${e.target}`,
    ja: (e) => d`${e.actor}がロール${e.target}を変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了角色 ${e.target}`,
    it: (e) => d`${e.actor} ha modificato il ruolo ${e.target}`,
    nl: (e) => d`${e.actor} heeft de rol ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 역할을 변경했습니다`,
    ar: (e) => d`عُدّل الدور ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`התפקיד ${e.target} שונה על ידי ${e.actor}`,
  },
});

export const RoleDeleted = defineEvent('role.deleted', {
  target: 'role',
  label: {
    en: 'Role deleted',
    de: 'Rolle gelöscht',
    fr: 'Rôle supprimé',
    es: 'Rol eliminado',
    'pt-BR': 'Função excluída',
    ja: 'ロール削除',
    'zh-CN': '角色已删除',
    it: 'Ruolo eliminato',
    nl: 'Rol verwijderd',
    ko: '역할 삭제됨',
    ar: 'تم حذف الدور',
    he: 'תפקיד נמחק',
  },
  describe: {
    en: (e) => d`${e.actor} deleted the role ${e.target}`,
    de: (e) => d`${e.actor} hat die Rolle ${e.target} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé le rôle ${e.target}`,
    es: (e) => d`${e.actor} eliminó el rol ${e.target}`,
    'pt-BR': (e) => d`${e.actor} excluiu a função ${e.target}`,
    ja: (e) => d`${e.actor}がロール${e.target}を削除しました`,
    'zh-CN': (e) => d`${e.actor}删除了角色 ${e.target}`,
    it: (e) => d`${e.actor} ha eliminato il ruolo ${e.target}`,
    nl: (e) => d`${e.actor} heeft de rol ${e.target} verwijderd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 역할을 삭제했습니다`,
    ar: (e) => d`حُذف الدور ${e.target} بواسطة ${e.actor}`,
    he: (e) => d`התפקיד ${e.target} נמחק על ידי ${e.actor}`,
  },
});
