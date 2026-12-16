import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  DATABASE_URL: { description: 'The Postgres the app and its audit log use' },
  BETTER_AUTH_SECRET: {
    description: 'better-auth signs session cookies with it: 32 or more random bytes',
  },
  BETTER_AUTH_URL: { description: "The app's own URL, such as http://localhost:3000" },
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
