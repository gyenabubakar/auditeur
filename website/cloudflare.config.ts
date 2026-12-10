import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'auditeur',
    compatibilityDate: '2026-09-26',
    assets: {
      notFoundHandling: '404-page',
    },
  },
});
