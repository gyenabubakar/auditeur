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

## Querying

`audit.query()` pages on a table of 10 000 000 entries, the tenant asked holding 5 000 000 of
them over two years, 50 entries a page, 200 runs each (same Mac, Postgres 18):

| Query                                         | p50    | p95    |
| --------------------------------------------- | ------ | ------ |
| `created:` a month, and one `action:`         | 0.6 ms | 3.4 ms |
| `created:` a month, and an `action:` category | 0.9 ms | 2.3 ms |
| `actor:` one actor                            | 1.5 ms | 6.7 ms |
| `outcome:denied`, and `created:` a month      | 0.6 ms | 1.0 ms |
| no filter, newest first                       | 0.9 ms | 2.8 ms |

Each search key has an index together with the time, so "this action, newest first" reads only
the rows it returns, however rare the action. The figures are the database's part; decrypting
and describing each entry adds the app's part.

The test servers in `compose.yaml` keep their data in memory, too little for 10 million entries,
so this one needs a Postgres with its data on disk (about 9 GB):

```bash
docker run -d --name auditeur-bench-pg -p 54400:5432 -v auditeur-bench-data:/var/lib/postgresql \
  -e POSTGRES_USER=auditeur -e POSTGRES_PASSWORD=auditeur -e POSTGRES_DB=auditeur postgres:18
```

```bash
pnpm build && node packages/postgres/bench/query.ts
```

`BENCH_URL` points it at another database, and `BENCH_ENTRIES` changes the size. Remove the
container and its volume when done:

```bash
docker rm -f auditeur-bench-pg && docker volume rm auditeur-bench-data
```

## Verifying

`verify()` on one tenant with 1 000 000 entries and a signed checkpoint every 1 000, on the same
Mac and Postgres 18: **29.6 s**, about 34 000 entries per second. It reads the chain in pages of
1 000, the next page while it checks the current one, and holds only one page in memory.

```bash
pnpm db:up && pnpm build && BENCH_ENTRIES=1000000 node packages/postgres/bench/verify.ts
```
