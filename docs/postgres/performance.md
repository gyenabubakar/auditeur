# Performance

Measured with `packages/postgres/bench/run.ts`, on Postgres 18 in Docker on a MacBook (Apple
silicon), Node 24. Docker on macOS adds a lot to each round trip (about 0.3 ms here), so these
numbers are higher than on a Linux server next to its database. Numbers from a 4 vCPU server
will replace these.

A "typical entry" here has a user actor and an affected user with emails, a target, a change and
metadata: six encrypted values and two emails in the subject directory.

| Measure                                            | Result            |
| -------------------------------------------------- | ----------------- |
| Business transaction alone (p50 / p95)             | 0.88 ms / 1.31 ms |
| Same, with one entry, deferred sealing (p50 / p95) | 2.31 ms / 4.13 ms |
| Added by the entry, `pg` binding (p50 / p95)       | 1.43 ms / 2.82 ms |
| Added by the entry, Drizzle binding (p50 / p95)    | 2.03 ms / 4.07 ms |
| Sealer, one tenant, batches of 5000                | 22 000 entries/s  |
| 8 writers on one tenant, deferred sealing          | 2 056 entries/s   |
| 8 writers on one tenant, inline sealing            | 1 186 entries/s   |

What an entry costs: two round trips (its keys, then the entry), and about 0.4 ms of work in
the app (validation, encryption, hashing). The `pg` binding prepares its statements; Drizzle's
driver cannot for raw queries, which is the difference between the two rows.

Inline sealing serializes writes per tenant: its limit here is about 1 200 entries per second
for one tenant. Above that, or with long business transactions (the lock is held until commit),
use deferred sealing.

Run it yourself:

```bash
pnpm db:up && pnpm build && node packages/postgres/bench/run.ts
```

## Verifying

`verify()` on one tenant with 1 000 000 entries and a signed checkpoint every 1 000, on the same
Mac and Postgres 18: **29.6 s**, about 34 000 entries per second. It reads the chain in pages of
1 000, the next page while it checks the current one, and holds only one page in memory.

```bash
pnpm db:up && pnpm build && BENCH_ENTRIES=1000000 node packages/postgres/bench/verify.ts
```
