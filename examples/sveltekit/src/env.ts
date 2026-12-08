import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  DATABASE_URL: { description: 'The Postgres the app and its audit log use' },
  AUDITEUR_KEK: {
    description: "Auditeur's key-encryption key: 32 random bytes in base64url (generateKek())",
  },
  AUDITEUR_SIGNING_KEY_ID: {
    description: 'The id of the checkpoint signing key, from `auditeur keys generate`',
  },
  AUDITEUR_SIGNING_PUBLIC_KEY: {
    description:
      "The public half of the signing key (the JWK's x), so the app can verify. The private half stays with the sealer.",
  },
});
