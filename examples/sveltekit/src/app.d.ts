import type { Member } from '#lib/server/members.ts';

declare global {
  namespace App {
    interface Locals {
      /** The member the signed-in user is, or `null` when no one is signed in. */
      member: Member | null;
    }
  }
}

export {};
