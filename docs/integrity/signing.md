# Signing checkpoints

The hash chain catches an entry changed or removed by someone who does not rewrite the whole
chain. Someone with write access to the tables can rewrite it: change an entry, then recompute
every hash after it. Signed checkpoints stop that. A **checkpoint** is a signed statement that a
tenant's chain had a given hash at a given sequence. Since each hash covers the one before it, a
checkpoint covers every entry up to its sequence. Rewriting a signed range needs the private key.

## Make a key

```bash
npx auditeur keys generate
```

It prints a key id (`sig_2026_12` by default), the private key, and the public key as a JWK.
Put the private key in your secret manager. Only the sealer and the purge job need it.

## Give the key to the sealer and the purge job only

The process that seals signs checkpoints when it has `signing.current`:

```ts
import { auditeur } from 'auditeur';

// the sealer's process, never the web app
const audit = auditeur({
  database,
  events,
  keys: { kek: process.env.AUDITEUR_KEK! },
  signing: {
    current: { keyId: 'sig_2026_12', privateKey: process.env.AUDITEUR_SIGNING_KEY! },
  },
});

audit.startSealer();
```

Or run the CLI with the key in the environment:

```bash
AUDITEUR_SIGNING_KEY=… npx auditeur seal --watch --key-id sig_2026_12
```

The web app gets the public keys only. With them it can verify, but it cannot sign:

```ts
auditeur({ ..., signing: { publicKeys: { sig_2026_12: '<the JWK x>' } } });
```

A break-in on the web app then cannot forge a checkpoint. This holds with inline sealing too:
the app seals, and the sealer process signs whatever the latest hash is.

On **Cloudflare Workers**, nothing runs forever. Make a second, small Worker with a Cron Trigger
(as often as once a minute) that calls `audit.seal()`, and give the signing key to that Worker
only.

## When checkpoints are made

A tenant gets a new checkpoint when its chain moved past the last one, and either 1000 entries
were added or the first of them was sealed 5 minutes ago:

```ts
auditeur({ ..., checkpoints: { every: 1000, maxAgeMs: 5 * 60_000 } });
```

An idle tenant gets no new checkpoint, but its last entries are still signed once the time
passes. `verify()` reports `checkpoint_overdue` when the newest entries stay unsigned for twice
that.

## Rotate a key

Make a new key, make it `current`, and keep the old public key:

```ts
signing: {
  current: { keyId: 'sig_2027_06', privateKey: process.env.AUDITEUR_SIGNING_KEY! },
  publicKeys: { sig_2026_12: '<old x>' },
},
```

Every checkpoint names its key id, so old checkpoints keep verifying. Never delete an old
public key: the checkpoints it signed are kept forever.

## Publish the public keys

```ts
const jwks = await audit.publicKeys(); // { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid, … }] }
```

Serving it, for example at `/.well-known/audit-keys.json`, is your choice. Customers and
auditors use it to check bundles you give them, without trusting you.

## What signing does not stop

Whoever holds the private key can sign a rewritten chain. Signing moves the trust from "anyone
with database access" to "whoever holds the key". To take it further, send each checkpoint to a
place nobody can change afterwards: an [anchor](./anchors.md). Without an anchor, `health()`
warns about this.
