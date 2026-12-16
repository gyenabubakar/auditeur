/**
 * Who belongs to a workspace, and with what role.
 *
 * The member is both the target and the affected user: its name and email are encrypted under
 * that person's key, so erasing them hides it. `role` is a plain string, since every app has its
 * own roles; the `admin-granted` default alert reads `changes.after.role` of
 * `member.role_updated`.
 */
import * as v from 'valibot';
import { defineEvent, pii, sensitive } from '~/events/index.ts';
import { d } from '~/query/describe.ts';

/**
 * The target is the invitation. The person may have no account yet: pass `affectedUser` when
 * they do, so their email is encrypted under their key; otherwise it is under the entry's own
 * key, like a `sensitive()` value.
 */
export const MemberInvited = defineEvent('member.invited', {
  target: 'invitation',
  affectedUser: 'optional',
  metadata: v.object({ email: v.string(), role: v.string() }),
  privacy: { 'metadata.email': pii('affectedUser') },
  label: {
    en: 'Member invited',
    de: 'Mitglied eingeladen',
    fr: 'Membre invité',
    es: 'Miembro invitado',
    'pt-BR': 'Membro convidado',
    ja: 'メンバーを招待',
    'zh-CN': '成员已邀请',
    it: 'Membro invitato',
    nl: 'Lid uitgenodigd',
    ko: '멤버 초대됨',
    ar: 'تمت دعوة عضو',
    he: 'חבר הוזמן',
  },
  describe: {
    en: (e) => d`${e.actor} invited ${e.metadata.email} as ${e.metadata.role}`,
    de: (e) => d`${e.actor} hat ${e.metadata.email} als ${e.metadata.role} eingeladen`,
    fr: (e) => d`${e.actor} a invité ${e.metadata.email} en tant que ${e.metadata.role}`,
    es: (e) => d`${e.actor} invitó a ${e.metadata.email} como ${e.metadata.role}`,
    'pt-BR': (e) => d`${e.actor} convidou ${e.metadata.email} como ${e.metadata.role}`,
    ja: (e) => d`${e.actor}が${e.metadata.email}を${e.metadata.role}として招待しました`,
    'zh-CN': (e) => d`${e.actor}邀请了${e.metadata.email}成为${e.metadata.role}`,
    it: (e) => d`${e.actor} ha invitato ${e.metadata.email} come ${e.metadata.role}`,
    nl: (e) => d`${e.actor} heeft ${e.metadata.email} uitgenodigd als ${e.metadata.role}`,
    ko: (e) => d`${e.actor}이(가) ${e.metadata.email}을(를) ${e.metadata.role}(으)로 초대했습니다`,
    ar: (e) => d`دعا ${e.actor} ${e.metadata.email} بصفة ${e.metadata.role}`,
    he: (e) => d`${e.actor} הזמין את ${e.metadata.email} בתפקיד ${e.metadata.role}`,
  },
});

export const MemberJoined = defineEvent('member.joined', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: v.object({ role: v.string(), invitationId: v.optional(v.string()) }),
  label: {
    en: 'Member joined',
    de: 'Mitglied beigetreten',
    fr: 'Nouveau membre',
    es: 'Nuevo miembro',
    'pt-BR': 'Novo membro',
    ja: 'メンバーが参加',
    'zh-CN': '成员已加入',
    it: 'Nuovo membro',
    nl: 'Lid toegetreden',
    ko: '멤버 참여함',
    ar: 'انضم عضو',
    he: 'חבר הצטרף',
  },
  describe: {
    en: (e) => d`${e.affectedUser} joined the workspace as ${e.metadata.role}`,
    de: (e) => d`${e.affectedUser} ist dem Workspace als ${e.metadata.role} beigetreten`,
    fr: (e) => d`${e.affectedUser} a rejoint l'espace de travail en tant que ${e.metadata.role}`,
    es: (e) => d`${e.affectedUser} se unió al espacio de trabajo como ${e.metadata.role}`,
    'pt-BR': (e) => d`${e.affectedUser} entrou no espaço de trabalho como ${e.metadata.role}`,
    ja: (e) => d`${e.affectedUser}が${e.metadata.role}としてワークスペースに参加しました`,
    'zh-CN': (e) => d`${e.affectedUser}以${e.metadata.role}身份加入了工作区`,
    it: (e) => d`${e.affectedUser} è entrato nello spazio di lavoro come ${e.metadata.role}`,
    nl: (e) => d`${e.affectedUser} is toegetreden tot de werkruimte als ${e.metadata.role}`,
    ko: (e) => d`${e.affectedUser}이(가) ${e.metadata.role}(으)로 워크스페이스에 참여했습니다`,
    ar: (e) => d`انضم ${e.affectedUser} إلى مساحة العمل بصفة ${e.metadata.role}`,
    he: (e) => d`${e.affectedUser} הצטרף לסביבת העבודה בתפקיד ${e.metadata.role}`,
  },
});

export const MemberRoleUpdated = defineEvent('member.role_updated', {
  target: 'member',
  targetIsPerson: true,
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

/** A free-text reason can name people, so it is encrypted with the entry's own key. */
export const MemberRemoved = defineEvent('member.removed', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: v.object({ reason: v.optional(v.string()) }),
  privacy: { 'metadata.reason': sensitive() },
  label: {
    en: 'Member removed',
    de: 'Mitglied entfernt',
    fr: 'Membre retiré',
    es: 'Miembro eliminado',
    'pt-BR': 'Membro removido',
    ja: 'メンバー削除',
    'zh-CN': '成员已移除',
    it: 'Membro rimosso',
    nl: 'Lid verwijderd',
    ko: '멤버 제거됨',
    ar: 'تمت إزالة عضو',
    he: 'חבר הוסר',
  },
  describe: {
    en: (e) => d`${e.actor} removed ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat ${e.affectedUser} entfernt`,
    fr: (e) => d`${e.actor} a retiré ${e.affectedUser}`,
    es: (e) => d`${e.actor} eliminó a ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} removeu ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}を削除しました`,
    'zh-CN': (e) => d`${e.actor}移除了${e.affectedUser}`,
    it: (e) => d`${e.actor} ha rimosso ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft ${e.affectedUser} verwijderd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}을(를) 제거했습니다`,
    ar: (e) => d`أزال ${e.actor} ${e.affectedUser}`,
    he: (e) => d`${e.actor} הסיר את ${e.affectedUser}`,
  },
});

/** The actor is the person who was invited. The target is the invitation. */
export const MemberInvitationRejected = defineEvent('member.invitation_rejected', {
  target: 'invitation',
  label: {
    en: 'Invitation declined',
    de: 'Einladung abgelehnt',
    fr: 'Invitation refusée',
    es: 'Invitación rechazada',
    'pt-BR': 'Convite recusado',
    ja: '招待を辞退',
    'zh-CN': '邀请已拒绝',
    it: 'Invito rifiutato',
    nl: 'Uitnodiging afgewezen',
    ko: '초대 거절됨',
    ar: 'تم رفض الدعوة',
    he: 'ההזמנה נדחתה',
  },
  describe: {
    en: (e) => d`${e.actor} declined an invitation`,
    de: (e) => d`${e.actor} hat eine Einladung abgelehnt`,
    fr: (e) => d`${e.actor} a refusé une invitation`,
    es: (e) => d`${e.actor} rechazó una invitación`,
    'pt-BR': (e) => d`${e.actor} recusou um convite`,
    ja: (e) => d`${e.actor}が招待を辞退しました`,
    'zh-CN': (e) => d`${e.actor}拒绝了一份邀请`,
    it: (e) => d`${e.actor} ha rifiutato un invito`,
    nl: (e) => d`${e.actor} heeft een uitnodiging afgewezen`,
    ko: (e) => d`${e.actor}이(가) 초대를 거절했습니다`,
    ar: (e) => d`رفض ${e.actor} دعوة`,
    he: (e) => d`${e.actor} דחה הזמנה`,
  },
});

/** As for `member.invited`, pass `affectedUser` when the email belongs to an account. */
export const MemberInvitationCanceled = defineEvent('member.invitation_canceled', {
  target: 'invitation',
  affectedUser: 'optional',
  metadata: v.object({ email: v.string() }),
  privacy: { 'metadata.email': pii('affectedUser') },
  label: {
    en: 'Invitation canceled',
    de: 'Einladung zurückgezogen',
    fr: 'Invitation annulée',
    es: 'Invitación cancelada',
    'pt-BR': 'Convite cancelado',
    ja: '招待を取り消し',
    'zh-CN': '邀请已取消',
    it: 'Invito annullato',
    nl: 'Uitnodiging ingetrokken',
    ko: '초대 취소됨',
    ar: 'تم إلغاء الدعوة',
    he: 'ההזמנה בוטלה',
  },
  describe: {
    en: (e) => d`${e.actor} canceled the invitation of ${e.metadata.email}`,
    de: (e) => d`${e.actor} hat die Einladung von ${e.metadata.email} zurückgezogen`,
    fr: (e) => d`${e.actor} a annulé l'invitation de ${e.metadata.email}`,
    es: (e) => d`${e.actor} canceló la invitación de ${e.metadata.email}`,
    'pt-BR': (e) => d`${e.actor} cancelou o convite de ${e.metadata.email}`,
    ja: (e) => d`${e.actor}が${e.metadata.email}への招待を取り消しました`,
    'zh-CN': (e) => d`${e.actor}取消了${e.metadata.email}的邀请`,
    it: (e) => d`${e.actor} ha annullato l'invito di ${e.metadata.email}`,
    nl: (e) => d`${e.actor} heeft de uitnodiging van ${e.metadata.email} ingetrokken`,
    ko: (e) => d`${e.actor}이(가) ${e.metadata.email}의 초대를 취소했습니다`,
    ar: (e) => d`ألغى ${e.actor} دعوة ${e.metadata.email}`,
    he: (e) => d`${e.actor} ביטל את ההזמנה של ${e.metadata.email}`,
  },
});

/**
 * A note support staff wrote about a member. Notes hold anything, so the note is `sensitive()`:
 * masked unless the reader may decrypt it, and it can be redacted entry by entry.
 */
export const MemberSupportNoteAdded = defineEvent('member.support_note_added', {
  target: 'member',
  targetIsPerson: true,
  affectedUser: 'required',
  metadata: v.object({ note: v.string() }),
  privacy: { 'metadata.note': sensitive() },
  label: {
    en: 'Support note added',
    de: 'Support-Notiz hinzugefügt',
    fr: 'Note de support ajoutée',
    es: 'Nota de soporte añadida',
    'pt-BR': 'Nota de suporte adicionada',
    ja: 'サポートメモ追加',
    'zh-CN': '客服备注已添加',
    it: 'Nota di supporto aggiunta',
    nl: 'Supportnotitie toegevoegd',
    ko: '지원 메모 추가됨',
    ar: 'تمت إضافة ملاحظة دعم',
    he: 'הערת תמיכה נוספה',
  },
  describe: {
    en: (e) => d`${e.actor} added a support note about ${e.affectedUser}`,
    de: (e) => d`${e.actor} hat eine Support-Notiz zu ${e.affectedUser} hinzugefügt`,
    fr: (e) => d`${e.actor} a ajouté une note de support sur ${e.affectedUser}`,
    es: (e) => d`${e.actor} añadió una nota de soporte sobre ${e.affectedUser}`,
    'pt-BR': (e) => d`${e.actor} adicionou uma nota de suporte sobre ${e.affectedUser}`,
    ja: (e) => d`${e.actor}が${e.affectedUser}に関するサポートメモを追加しました`,
    'zh-CN': (e) => d`${e.actor}添加了一条关于${e.affectedUser}的客服备注`,
    it: (e) => d`${e.actor} ha aggiunto una nota di supporto su ${e.affectedUser}`,
    nl: (e) => d`${e.actor} heeft een supportnotitie over ${e.affectedUser} toegevoegd`,
    ko: (e) => d`${e.actor}이(가) ${e.affectedUser}에 대한 지원 메모를 추가했습니다`,
    ar: (e) => d`أضاف ${e.actor} ملاحظة دعم بخصوص ${e.affectedUser}`,
    he: (e) => d`${e.actor} הוסיף הערת תמיכה על ${e.affectedUser}`,
  },
});
