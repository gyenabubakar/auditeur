# Erasure, redaction and access requests

These are operator actions, run from a job, an admin screen or the CLI. Each one writes its own
entry to the log, in the same transaction as the change.

## Erasing a person

```ts
const receipt = await audit.erase({ tenantId, subjectId: 'usr_456', requestRef: 'DSR-889' });
```

In one transaction, `erase()`:

1. refuses with `AuditHoldError` when an active [hold](./holds.md) covers the person, or any
   entry that mentions them;
2. destroys the person's key, so their personal data in every entry becomes unreadable at once:
   the email and name in every snapshot, the IP and user agent of their own actions, and every
   `pii()` field about them;
3. removes them from the email directory, so `actor:` or `affected_user:` with their email
   finds nothing;
4. writes `data.erased`, with `affectedUser: { id }` only. A record that kept the email would
   bring back what was erased.

No row is updated and no hash changes: `verify()` still passes after any number of erasures. The
receipt says which keys were destroyed and how many entries mention the person.

What stays, on purpose: the person's id, the actions, times and outcomes, and values that were
never theirs, such as the IP of an anonymous visitor who failed to log in as them.

**The id is a pseudonym, not anonymous.** If your own tables still map `usr_456` to a person,
that person can still be found through them. Erase or replace that mapping too.

**Other instances** may still read with the key they cached, for up to the key cache time
(60 s by default). **Backups** that hold the key undo the erasure for whoever restores them:
see [backups](../postgres/backups.md).

### The erasure certificate

The web app has no signing key, so it cannot sign. The sealer signs a certificate once it has
sealed the `data.erased` entry:

```ts
const certificate = await audit.erasureCertificate({ tenantId, eventId: receipt.eventId });
// null until the sealer has run
```

`certificate.payload` is canonical JSON (spec section 12): the person, your request reference,
the keys destroyed, the entries affected, when, and the entry's place in the chain.
`certificate.signature` signs it with the log's signing key. Hand both to the person or to a
regulator; they can check the signature against your published keys.

## Redacting one entry

```ts
await audit.redact({ tenantId, entryId, reason: 'support note held a password' });
```

This destroys the entry's own key, so its `sensitive()` values become unreadable. It respects
holds, writes `data.redacted`, and changes no hash.

It is also the fix for a field someone forgot to mark `secret()`, **if** it was at least
`sensitive()`. A field with no marker is stored in clear, and only a purge removes it. So mark
fields when you write the event, and turn on `dev: true` while you build: it warns about fields
that look like an email, an IP or a token and have no marker.

## Access requests

```ts
for await (const chunk of audit.exportForSubject({ tenantId, subjectId: 'usr_456' })) {
  response.write(chunk);
}
```

One JSON document with every entry that mentions the person, in any role, grouped by action,
each with its description. Only that person's own personal data is decrypted: other people in
the same entries show as `{ "$redacted": "pii" }`, and `sensitive()` values stay masked. It passes
through `authorize` (operation `subject_export`) and writes `audit_log.subject_exported`.

## Access events

Reading someone's personal data can be worth logging. Mark such events `access`:

```ts
import { defineEvent } from 'auditeur';

const ProfileViewed = defineEvent('member.profile_viewed', {
  standalone: true,
  affectedUser: 'required',
  access: true, // or { windowMinutes: 60 }
});
```

Views by one actor of one person are logged once per window, 15 minutes by default, however
many times the page loads. Log views of personal data only: page views in general are
telemetry, not audit.

## From the command line

```bash
AUDITEUR_KEK=… npx auditeur erase --tenant acme --subject usr_456 --ref DSR-889 --by ops:jane
```

```bash
AUDITEUR_KEK=… npx auditeur redact --tenant acme --entry 01J… --reason "pasted a password" --by ops:jane
```

```bash
AUDITEUR_KEK=… npx auditeur export-subject --tenant acme --subject usr_456 --by ops:jane
```

`AUDITEUR_KEK` is the app's KEK; if the app sets `keys.kekId`, set `AUDITEUR_KEK_ID` to the same
id. `--by` names who ran it; it is the actor of the entry the command writes. `erase` and `redact`
need the database rights of `auditeur_eraser`; `export-subject` needs only those of
`auditeur_writer` ([roles](../postgres/roles.md)).
