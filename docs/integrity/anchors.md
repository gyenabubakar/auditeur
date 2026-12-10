# Anchors

An anchor keeps a copy of every checkpoint outside your database, somewhere even you cannot
change afterwards. If the database and the signing key are both in the wrong hands, history that
was already copied out still cannot be rewritten without the copies disagreeing.

The sealer sends checkpoints to each anchor after they commit, oldest first. A failed send never
blocks writing or sealing: it is retried on the next run, and `health().anchors` shows how far
each anchor is behind.

```ts
import { auditeur } from 'auditeur';
import { s3Anchor, webhookAnchor } from 'auditeur/anchors';

auditeur({ ..., anchors: [s3Anchor({ … }), webhookAnchor({ … })] });
```

Give anchors to the process that runs the sealer. `verify({ anchors: true })` reads them back,
so give them to the process that verifies too, if it is another one.

## S3 with Object Lock

```ts
s3Anchor({
  bucket: 'acme-audit-anchors',
  region: 'eu-west-1',
  accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  retainDays: 2555, // 7 years, the default
});
```

The bucket must have Object Lock turned on (which turns on versioning). Each copy is written in
**compliance mode**: nobody, not even the account's root user, can delete it or shorten its
retention. An overwrite only adds a newer version, so the anchor reads the **oldest** version of
each copy. It signs its own requests (no AWS SDK), so it runs on every runtime. For other
S3-compatible stores, pass `endpoint`.

## Cloudflare R2

R2 has no per-object lock. It has **bucket locks**: rules that block deleting and overwriting
objects under a prefix. Add one for the anchor's prefix (`auditeur/` by default) in the
dashboard or with Wrangler. Without the rule, the anchor protects nothing.

Through R2's S3 API, from any runtime:

```ts
import { r2Anchor } from 'auditeur/anchors';

r2Anchor({ accountId, accessKeyId, secretAccessKey, bucket: 'audit-anchors' });
```

Or from a Worker, through its R2 binding, with no credentials in code:

```ts
import { r2BindingAnchor } from 'auditeur/anchors';

r2BindingAnchor({ bucket: env.AUDIT_ANCHORS });
```

## Webhook

```ts
webhookAnchor({
  url: 'https://anchors.customer.example/in',
  read: { url: 'https://anchors.customer.example/out' }, // optional
});
```

Each checkpoint is sent as a JSON `POST`. It is signed, so the receiver can check it came from
you with your [public keys](./signing.md#publish-the-public-keys): no shared secret is needed.

The receiver's side of the contract:

- Store each checkpoint once, keyed by `tenantId` and `sequence`. Never overwrite it.
- With `read`, answer `GET {read.url}?tenantId=…&sequence=…` with the stored checkpoint as JSON,
  or 404.

Without `read`, `verify({ anchors: true })` says it could not check this anchor. It never counts
it as a pass.

With `read`, `verify()` asks only about the checkpoints the database still has, so a webhook
anchor catches a changed checkpoint but not a deleted one: someone who deletes the newest
entries and checkpoints, or restores an old backup, is not caught. S3, R2 and file anchors list
their copies and are.

## File

```ts
import { fileAnchor } from 'auditeur/anchors';

fileAnchor({ path: './anchors.ndjson' });
```

Appends each checkpoint to a local file (Node, Bun, Deno). For development, or for committing
the file to a git repository you push somewhere else.

## Your own

An anchor is `{ name, publish(checkpoint), fetch?(tenantId, sequence), list?(tenantId) }`.
`publish` throws to be retried. With `list`, `verify()` also finds checkpoints the database lost.
