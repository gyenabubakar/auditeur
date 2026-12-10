/**
 * Teams inside a workspace, and who is in them. The target is the team, named as it is called
 * now. `team.updated` accepts any object, like `workspace.settings_updated`: copy it and declare
 * your fields if any hold personal data.
 */
import * as v from 'valibot';
import { defineEvent } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

export const TeamCreated = defineEvent('team.created', {
  target: 'team',
  label: {
    en: 'Team created',
    de: 'Team erstellt',
    fr: 'Équipe créée',
    es: 'Equipo creado',
    'pt-BR': 'Equipe criada',
    ja: 'チーム作成',
    'zh-CN': '团队已创建',
    it: 'Team creato',
    nl: 'Team aangemaakt',
    ko: '팀 생성됨',
  },
  describe: {
    en: (e) => d`${e.actor} created the team ${e.target}`,
    de: (e) => d`${e.actor} hat das Team ${e.target} erstellt`,
    fr: (e) => d`${e.actor} a créé l'équipe ${e.target}`,
    es: (e) => d`${e.actor} creó el equipo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} criou a equipe ${e.target}`,
    ja: (e) => d`${e.actor}がチーム${e.target}を作成しました`,
    'zh-CN': (e) => d`${e.actor}创建了团队 ${e.target}`,
    it: (e) => d`${e.actor} ha creato il team ${e.target}`,
    nl: (e) => d`${e.actor} heeft het team ${e.target} aangemaakt`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 팀을 생성했습니다`,
  },
});

export const TeamUpdated = defineEvent('team.updated', {
  target: 'team',
  changes: v.record(v.string(), v.unknown()),
  label: {
    en: 'Team changed',
    de: 'Team geändert',
    fr: 'Équipe modifiée',
    es: 'Equipo modificado',
    'pt-BR': 'Equipe alterada',
    ja: 'チーム変更',
    'zh-CN': '团队已更改',
    it: 'Team modificato',
    nl: 'Team gewijzigd',
    ko: '팀 변경됨',
  },
  describe: {
    en: (e) => d`${e.actor} changed the team ${e.target}`,
    de: (e) => d`${e.actor} hat das Team ${e.target} geändert`,
    fr: (e) => d`${e.actor} a modifié l'équipe ${e.target}`,
    es: (e) => d`${e.actor} modificó el equipo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} alterou a equipe ${e.target}`,
    ja: (e) => d`${e.actor}がチーム${e.target}を変更しました`,
    'zh-CN': (e) => d`${e.actor}更改了团队 ${e.target}`,
    it: (e) => d`${e.actor} ha modificato il team ${e.target}`,
    nl: (e) => d`${e.actor} heeft het team ${e.target} gewijzigd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 팀을 변경했습니다`,
  },
});

export const TeamDeleted = defineEvent('team.deleted', {
  target: 'team',
  label: {
    en: 'Team deleted',
    de: 'Team gelöscht',
    fr: 'Équipe supprimée',
    es: 'Equipo eliminado',
    'pt-BR': 'Equipe excluída',
    ja: 'チーム削除',
    'zh-CN': '团队已删除',
    it: 'Team eliminato',
    nl: 'Team verwijderd',
    ko: '팀 삭제됨',
  },
  describe: {
    en: (e) => d`${e.actor} deleted the team ${e.target}`,
    de: (e) => d`${e.actor} hat das Team ${e.target} gelöscht`,
    fr: (e) => d`${e.actor} a supprimé l'équipe ${e.target}`,
    es: (e) => d`${e.actor} eliminó el equipo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} excluiu a equipe ${e.target}`,
    ja: (e) => d`${e.actor}がチーム${e.target}を削除しました`,
    'zh-CN': (e) => d`${e.actor}删除了团队 ${e.target}`,
    it: (e) => d`${e.actor} ha eliminato il team ${e.target}`,
    nl: (e) => d`${e.actor} heeft het team ${e.target} verwijderd`,
    ko: (e) => d`${e.actor}이(가) ${e.target} 팀을 삭제했습니다`,
  },
});

export const TeamMemberAdded = defineEvent('team.member_added', {
  target: 'team',
  affectedUser: 'required',
  label: {
    en: 'Team member added',
    de: 'Teammitglied hinzugefügt',
    fr: "Membre d'équipe ajouté",
    es: 'Miembro de equipo añadido',
    'pt-BR': 'Membro da equipe adicionado',
    ja: 'チームメンバー追加',
    'zh-CN': '团队成员已添加',
    it: 'Membro del team aggiunto',
    nl: 'Teamlid toegevoegd',
    ko: '팀 멤버 추가됨',
  },
  describe: {
    en: (e) => d`${e.actor} added ${e.affectedUser} to the team ${e.target}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} zum Team ${e.target} hinzugefügt`,
    fr: (e) => d`${e.actor} a ajouté ${e.affectedUser} à l'équipe ${e.target}`,
    es: (e) => d`${e.actor} añadió a ${e.affectedUser} al equipo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} adicionou ${e.affectedUser} à equipe ${e.target}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}をチーム${e.target}に追加しました`,
    'zh-CN': (e) => d`${e.actor}将${e.affectedUser}添加到了团队 ${e.target}`,
    it: (e) => d`${e.actor} ha aggiunto ${e.affectedUser} al team ${e.target}`,
    nl: (e) => d`${e.actor} heeft ${e.affectedUser} toegevoegd aan het team ${e.target}`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}을(를) ${e.target} 팀에 추가했습니다`,
  },
});

export const TeamMemberRemoved = defineEvent('team.member_removed', {
  target: 'team',
  affectedUser: 'required',
  label: {
    en: 'Team member removed',
    de: 'Teammitglied entfernt',
    fr: "Membre d'équipe retiré",
    es: 'Miembro de equipo eliminado',
    'pt-BR': 'Membro da equipe removido',
    ja: 'チームメンバー削除',
    'zh-CN': '团队成员已移除',
    it: 'Membro del team rimosso',
    nl: 'Teamlid verwijderd',
    ko: '팀 멤버 제거됨',
  },
  describe: {
    en: (e) => d`${e.actor} removed ${e.affectedUser} from the team ${e.target}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} aus dem Team ${e.target} entfernt`,
    fr: (e) => d`${e.actor} a retiré ${e.affectedUser} de l'équipe ${e.target}`,
    es: (e) => d`${e.actor} quitó a ${e.affectedUser} del equipo ${e.target}`,
    'pt-BR': (e) => d`${e.actor} removeu ${e.affectedUser} da equipe ${e.target}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}をチーム${e.target}から削除しました`,
    'zh-CN': (e) => d`${e.actor}将${e.affectedUser}从团队 ${e.target} 中移除了`,
    it: (e) => d`${e.actor} ha rimosso ${e.affectedUser} dal team ${e.target}`,
    nl: (e) => d`${e.actor} heeft ${e.affectedUser} verwijderd uit het team ${e.target}`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}을(를) ${e.target} 팀에서 제거했습니다`,
  },
});
