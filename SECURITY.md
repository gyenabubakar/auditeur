# Security policy

Auditeur keeps audit logs that teams show to auditors, and personal data that must stay
private. A bug that weakens either is a security bug. Please report it privately first.

## Reporting a vulnerability

Use GitHub's private reporting: open the [Security tab](https://github.com/gyenabubakar/auditeur/security)
of this repo and choose **Report a vulnerability**. Only the maintainers see the report.

Please do not open a public issue, pull request or discussion about it until a fix is out.

Include what you can of:

- what an attacker can do, and what access they need first (the web app's database role,
  database owner rights, the signing key, a reader of the audit log UI…)
- the package and version, and the database and runtime
- steps or code that show it

## What happens next

- We aim to confirm we got your report within 3 working days, and to tell you within 10
  working days whether we see it as a vulnerability.
- We fix it on a private branch, and ask you to check the fix if you want to.
- We release the fix, then publish a GitHub security advisory that credits you, unless you
  ask us not to. We ask for a CVE for anything that affects a released version.
- If a fix takes more than 90 days, we agree the disclosure date with you.

## Supported versions

Before 1.0, only the latest release gets security fixes. Upgrade to it to get one.

## What counts

The [threat model](https://auditeur.gyen.dev/docs/integrity/threat-model/) says what Auditeur promises. A way to break
one of these promises is in scope:

- **Tamper evidence.** A change to stored entries, seals, checkpoints or anchors that
  `verify()` or `verifyBundle()` does not report, given the layers the
  threat model says you run.
- **Personal data at rest.** Reading encrypted values without the KEK, or after an erasure
  destroyed their key; a `secret()` value reaching storage unmasked.
- **Tenants.** Code running in one tenant's context reading another tenant's entries without
  `crossTenant`, or changing another tenant's keys, streams or holds at all.
- **Reads.** A read of the log that is not itself logged, or that `authorize` should have
  refused.
- **Log streams and anchors.** A destination URL that reaches a local or private host despite
  the checks, or a delivery that leaks credentials.
- **The UI packages.** Script injection or data leaks through `@auditeur/svelte` or the
  shadcn-svelte blocks, from data stored in an entry.
- **Releases.** A published package that differs from this repo's code, or lacks the
  provenance it should have.

## What does not count

- Anything the threat model already says Auditeur cannot stop, such as someone who controls
  the database, the signing key and every anchor.
- Attacks that need your app's own secrets (the KEK, the signing key, database owner rights)
  and gain nothing beyond what those already give.
- Bugs in your app's own `authorize`, resolvers or event definitions.
- Denial of service by sending a very large amount of data, unless a small input causes it.
