// A chaos sealer: seals in small batches until it is killed.
import { app, env } from './shared.ts';

const { audit } = app(env(), 'deferred');

for (;;) {
  await audit.seal({ limit: 25 }).catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 5));
}
