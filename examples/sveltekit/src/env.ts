import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  DATABASE_URL: { description: 'The Postgres the app and its audit log use' },
  AUDITEUR_KEK: {
    description: "Auditeur's key-encryption key: 32 random bytes in base64url (generateKek())",
  },
});
