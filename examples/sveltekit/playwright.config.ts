import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { defineConfig } from '@playwright/test';
import { TEST_KEK } from 'auditeur/testing';

// Made for this run only. The app verifies with the public key and never signs.
const { publicKey } = generateKeyPairSync('ed25519');

export default defineConfig({
  testDir: 'e2e',
  // One database for all tests, and they sign in as the same members: one at a time.
  workers: 1,
  use: { baseURL: 'http://localhost:3000' },
  webServer: {
    // Run `pnpm build` first. Locally, a running `pnpm dev` is used instead.
    command: 'node build',
    url: 'http://localhost:3000/login',
    reuseExistingServer: !process.env.CI,
    env: {
      PORT: '3000',
      ORIGIN: 'http://localhost:3000',
      DATABASE_URL:
        process.env.DATABASE_URL ?? 'postgres://example:example@localhost:54330/example',
      BETTER_AUTH_SECRET: randomBytes(32).toString('base64url'),
      BETTER_AUTH_URL: 'http://localhost:3000',
      // Fixed, so a second run can still read what the first one encrypted.
      AUDITEUR_KEK: TEST_KEK,
      AUDITEUR_SIGNING_KEY_ID: 'sig_e2e',
      AUDITEUR_SIGNING_PUBLIC_KEY: publicKey.export({ format: 'jwk' }).x!,
    },
  },
});
