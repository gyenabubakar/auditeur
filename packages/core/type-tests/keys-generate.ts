// Shows that the config `npx auditeur keys generate` prints compiles as pasted. `run.spec.ts`
// checks that the CLI prints exactly the lines between the two markers.
import type { AuditeurOptions } from '~/auditeur-types.ts';

interface NodeProcess {
  env: Record<string, string | undefined>;
}

declare const process: NodeProcess;

export const config: Pick<AuditeurOptions<unknown>, 'signing'> = {
  // keys generate: start
  signing: {
    current: { keyId: 'sig_2026_12', privateKey: process.env.AUDITEUR_SIGNING_KEY! },
    publicKeys: {
      // The public keys you used before, so their checkpoints still verify.
    },
  },
  // keys generate: end
};
