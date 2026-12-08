# Preparing for your first audit

Auditeur helps you produce evidence. It does not certify anyone: the auditor decides what is
enough.

## Months before

1. **Choose the packs** your audit uses, and pass them in `packs`. Startup fails until every event
   they name is registered: add the [catalog](../catalog.md) events you are missing, and log them
   where they happen.
2. **Set retention** so each tier keeps a pack's events at least as long as its
   `retention.minimum`. Startup warns when one does not.
3. **Turn on signing and an anchor.** Without them, someone with database access can rewrite the
   log unnoticed, and `health()` says so.
4. **Run coverage in CI**, against a database your end-to-end tests have used:

   ```bash
   npx auditeur coverage --config ./audit.js --ci
   ```

   It fails when an event a pack needs is never written. In development, turn on the
   [unaudited-change detector](../postgres/unaudited-changes.md) too.

The log only holds what happened after it was set up: nothing is backfilled. Start early, so the
audit period is covered.

## During the audit

For each control the auditor samples:

```bash
npx auditeur evidence --config ./audit.js --tenant acme --pack soc2 --control CC6.3 \
  --period 2026-03 --by "sam (security)" --out ./evidence/CC6.3
```

Give them the folder. Its README lists the control's limits: read them first, and be ready to
show the other evidence they point to.

If they ask whether the log could have been changed, run `verify()` for the tenant, or give them
the folder's `bundle.ndjson` and your published public keys:

```bash
npx auditeur verify --bundle ./evidence/CC6.3/bundle.ndjson --keys keys.json
```

Each evidence request is itself logged as `audit_log.evidence_generated`.
