// The service layer: business changes and their audit entries, in one transaction.
import { eq } from 'drizzle-orm';
import { audit } from '#lib/server/audit/audit.ts';
import { MemberRoleChangeDenied, MemberRoleUpdated } from '#lib/server/audit/events.ts';
import { db } from '#lib/server/db/db.ts';
import { members } from '#lib/server/db/schema.ts';

export const TENANT = 'tenant_acme';

export type Role = (typeof members.$inferSelect)['role'];

export type Member = typeof members.$inferSelect;

export interface RoleChange {
  /** Who makes the change. */
  actor: Member;
  memberId: string;
  role: Role;
}

export type RoleChangeResult = 'changed' | 'unchanged' | 'denied' | 'not_found';

/** Who acts, for Auditeur: the member, in this app's one tenant. */
export function contextOf(member: Member) {
  return {
    tenantId: TENANT,
    actor: {
      type: 'user' as const,
      user: { id: member.id, email: member.email, name: member.name },
    },
  };
}

export function listMembers(): Promise<Member[]> {
  return db.select().from(members).orderBy(members.name);
}

async function findMember(id: string): Promise<Member | null> {
  const [member] = await db.select().from(members).where(eq(members.id, id));

  return member ?? null;
}

export async function findMemberByEmail(email: string): Promise<Member | null> {
  const [member] = await db.select().from(members).where(eq(members.email, email));

  return member ?? null;
}

/** Changes a member's role. Only admins may: anyone else gets a denial entry. */
export async function changeRole(change: RoleChange): Promise<RoleChangeResult> {
  return audit.context.run(contextOf(change.actor), async () => {
    if (change.actor.role !== 'admin') {
      const member = await findMember(change.memberId);

      if (member === null) return 'not_found';

      // A denial commits on its own: there is no business change to tie it to.
      await MemberRoleChangeDenied.deny({
        target: { id: member.id, name: member.name },
        reason: 'Only admins can change roles',
      });

      return 'denied';
    }

    return db.transaction(async (tx): Promise<RoleChangeResult> => {
      // Locked, so `before` is the role this change really replaces, even under concurrent edits.
      const [member] = await tx
        .select()
        .from(members)
        .where(eq(members.id, change.memberId))
        .for('update');

      if (member === undefined) return 'not_found';

      if (member.role === change.role) return 'unchanged';

      await tx.update(members).set({ role: change.role }).where(eq(members.id, member.id));
      // Written in the same transaction: both commit, or neither.
      await MemberRoleUpdated.log({
        tx,
        target: { id: member.id, name: member.name },
        affectedUser: { id: member.id, email: member.email, name: member.name },
        changes: { before: { role: member.role }, after: { role: change.role } },
      });

      return 'changed';
    });
  });
}
