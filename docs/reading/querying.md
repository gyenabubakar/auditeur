# Querying the log

An audit log is read by asking questions: "every role change Ada made in March", "everything
refused from Germany". Each question is one filter.

```ts
const page = await audit.query({ filter: 'action:member.* outcome:denied created:2026-03' });
// { entries: AuditEntryView[], nextCursor: string | null }
```

## The filter language

| Key              | Values                                                                             |
| ---------------- | ---------------------------------------------------------------------------------- |
| `actor:`         | an actor id, or an email                                                           |
| `actor_type:`    | `user`, `api_key`, `system`, `agent`, `impersonation`, `anonymous`                 |
| `action:`        | an action, or a category: `member.*`                                               |
| `outcome:`       | `allowed` or `denied`                                                              |
| `affected_user:` | a user id, or an email                                                             |
| `target:`        | a target type (`member`) or a target id                                            |
| `changed:`       | a field that changed                                                               |
| `country:`       | a two-letter code, such as `GH`                                                    |
| `request_id:`    | a request id                                                                       |
| `created:`       | `2026`, `2026-03`, `2026-03-12`, `2026-03-01..2026-03-15`, `>=2026-03`, `<2026-04` |
| `sealed:`        | `true` or `false`                                                                  |

- Several values for one key mean **or**: `action:member.removed action:api_key.revoked`.
  Different keys mean **and**.
- `created:` is when the thing happened: the time the caller gave for external events, else
  the time it was recorded. Dates are UTC. A range `a..b` includes all of `b`.
- Quote a value with spaces: `actor:"CI deploy key"`.
- There is no free-text search. A bare word is an error that lists the keys.

The same filter can be built in code, or written as a plain object. All three give the same
`FilterAst`, which is plain data you can send from a browser to your server or store:

```ts
import { filter, parseFilter } from 'auditeur';

parseFilter('action:member.* outcome:denied');
filter().action('member.*').outcome('denied').ast;
({ action: 'member.*', outcome: 'denied' });
```

`formatFilter(ast)` turns it back into text.

## Searching by email

`actor:jane@acme.com` works without storing Jane's email. The email is hashed with the tenant's
index key and looked up in the subject directory, which gives her id.

The `audit_log.viewed` entry this read writes keeps the filter, with each email in it as
`email:` and the first 16 hex characters of that hash, so the log of reads stores no email.

## Pages and order

Pages are 50 entries by default (`limit`, up to 1000). Pass `nextCursor` as `cursor` for the next
one. Cursors are stable while new entries arrive.

```ts
let cursor = null;

do {
  const page = await audit.query({ filter, cursor });
  // …
  cursor = page.nextCursor;
} while (cursor !== null);
```

`order: 'newest'` (the default) is by when it happened, newest first. `order: 'sequence'` walks
the sealed entries in chain order, as an auditor reading the chain does.

## One event, typed

```ts
import { MemberRoleUpdated } from 'auditeur/events/members';

const page = await MemberRoleUpdated.query({ filter: 'created:2026-03' });

page.entries[0]?.changes?.after?.role; // string | undefined
```

## Who may read what

```ts
import { auditeur } from 'auditeur';

auditeur({
  ...,
  authorize: async ({ reader, tenantId, operation }) => ({
    allow: await isAdmin(reader?.actor, tenantId),
    pii: 'decrypt',     // or 'mask'
    sensitive: 'mask',  // or 'decrypt'
  }),
});
```

`authorize` runs inside every `query()`, `export()`, `exportForSubject()` (operation
`subject_export`), `evidence()` and `evidenceExport()` (operation `evidence`), with the reader's
context, so no read can skip it. Without it, every read is allowed, personal data is decrypted, and `sensitive()`
values are masked. Your own routes still decide who can reach them.

- A masked value reads as `{ $redacted: 'pii' }` or `{ $redacted: 'sensitive' }`, never as
  `null`. A value whose key was destroyed reads as `{ $redacted: 'erased' }`. A UI can tell
  "hidden from you", "erased" and "empty" apart. `isRedacted(value)` checks for one.
- A reader in tenant A's context cannot read tenant B, unless `authorize` returns
  `crossTenant: true`.
- A refused read throws `AuditPermissionError`.
- Calls that change or manage a tenant (`streams.*`, `hold()`, `release()`, `erase()`,
  `redact()`, `purge()` and the like) do not ask `authorize`: your routes decide who may make
  them. But inside a context of tenant A, a `tenantId` of tenant B is refused with
  `AuditPermissionError`, even with `crossTenant`. Code that works on every tenant, such as a
  job, runs outside a context.

## Every read is logged

`query()` writes an `audit_log.viewed` entry with the filter and the number of entries returned:
one per reader and filter every 10 minutes, so paging does not flood the log. `export()` and
`exportBundle()` write `audit_log.exported` (a bundle with format `bundle`), and `evidence()` and `evidenceExport()` write `audit_log.evidence_generated`. These are normal entries: `action:audit_log.*` finds them.

## Speed

On a Mac with Postgres 18 in Docker, with 10 million entries and the tenant asked holding half
of them: see [performance](../postgres/performance.md#querying). Every key is backed by an
index, or narrowed by the tenant and time index. `changed:` on its own, over a long time, reads
more rows than the others: add `created:` to keep it fast.
