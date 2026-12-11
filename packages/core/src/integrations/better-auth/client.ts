import type { BetterAuthClientPlugin } from 'better-auth/client';
import type { auditeur } from './plugin.ts';

/**
 * The browser side of the `auditeur()` plugin, for `createAuthClient({ plugins })`. It adds
 * `authClient.auditeur.activity()`: the signed-in person's own entries. It holds no code of the
 * server plugin, only its types.
 */
export function auditeurClient() {
  return {
    id: 'auditeur',
    $InferServerPlugin: {} as ReturnType<typeof auditeur<unknown>>,
  } satisfies BetterAuthClientPlugin;
}
