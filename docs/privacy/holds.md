# Legal holds

A hold keeps entries from being erased, redacted or purged, for example during a lawsuit or a
tax audit.

```ts
const hold = await audit.hold({ tenantId, subjectId: 'usr_456', reason: 'case 2026-17' });
await audit.release({ tenantId, holdId: hold.holdId });
```

A hold covers:

- with `subjectId`: every entry that mentions that person, in any role;
- with `filter`: every entry that matches, such as `action:billing.* created:<2027`;
- with both: entries that match both;
- with neither: the whole tenant.

While a hold is active:

- `erase()` refuses a person the hold names, or one mentioned by any entry it covers;
- `redact()` refuses an entry it covers;
- `purge()` skips the entries it covers.

Each refusal is an `AuditHoldError` whose `holdId` names the hold.

Placing and releasing are logged as `audit_log.hold_placed` and `audit_log.hold_released`. In
that entry the reason is encrypted, but the list of holds keeps it in clear, and erasure does not
reach it: write a case number, not a person's name. A hold is never deleted: once released, it
stays as a record. An email in a hold's filter is turned into the person's id before it is
stored.

`audit.holds({ tenantId })` lists the active holds; pass `active: false` for released ones too.

Placing a hold and an erase, redact or purge of the same tenant never run at the same time:
each takes the tenant's lock, so a hold placed during a purge either comes first and is
respected, or comes after and finds the purge done.

```bash
AUDITEUR_KEK=… npx auditeur hold --tenant acme --subject usr_456 --reason "case 2026-17" --by legal:sam
```

```bash
AUDITEUR_KEK=… npx auditeur release --tenant acme --hold hold_01J… --by legal:sam
```
