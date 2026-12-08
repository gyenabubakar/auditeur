# Performance

Measured on an AWS `c7i.xlarge` (4 vCPUs, Intel Xeon Platinum 8488C, 8 GB), with Postgres 18 in
Docker on the same machine and Node 24. The database and the app share the 4 vCPUs, so a
database of its own would do better.

## Writing

Measured with `packages/postgres/bench/run.ts`. A "typical entry" here has a user actor and an
affected user with emails, a target, a change and metadata: six encrypted values and two emails
in the subject directory.

| Measure                                            | Result            |
| -------------------------------------------------- | ----------------- |
| Business transaction alone (p50 / p95)             | 0.48 ms / 1.55 ms |
| Same, with one entry, deferred sealing (p50 / p95) | 1.84 ms / 3.71 ms |
| Added by the entry, `pg` binding (p50 / p95)       | 1.37 ms / 2.16 ms |
| Added by the entry, Drizzle binding (p50 / p95)    | 2.19 ms / 2.93 ms |
| Sealer, one tenant, batches of 5000                | 20 940 entries/s  |
| 8 writers on one tenant, deferred sealing          | 1 480 entries/s   |
| 8 writers on one tenant, inline sealing            | 1 077 entries/s   |

What an entry costs: two round trips (its keys, then the entry), and about 0.4 ms of work in
the app (validation, encryption, hashing). The `pg` binding prepares its statements; Drizzle's
driver cannot for raw queries, which is the difference between the two rows.

Inline sealing serializes writes per tenant: its limit here is about 1 100 entries per second
for one tenant. Above that, or with long business transactions (the lock is held until commit),
use deferred sealing.

Run it yourself:

```bash
pnpm db:up && pnpm build && node packages/postgres/bench/run.ts
```

## Querying

`audit.query()` pages on a table of 10 000 000 entries, the tenant asked holding 5 000 000 of
them over two years, 50 entries a page, 200 runs each:

| Query                                         | p50    | p95    |
| --------------------------------------------- | ------ | ------ |
| `created:` a month, and one `action:`         | 0.7 ms | 8.2 ms |
| `created:` a month, and an `action:` category | 1.1 ms | 5.2 ms |
| `actor:` one actor                            | 0.8 ms | 1.2 ms |
| `outcome:denied`, and `created:` a month      | 0.6 ms | 1.1 ms |
| no filter, newest first                       | 0.8 ms | 1.1 ms |

Each search key has an index together with the time, so "this action, newest first" reads only
the rows it returns, however rare the action. The figures are the database's part; decrypting
and describing each entry adds the app's part.

The test servers in `compose.yaml` keep their data in memory, too little for 10 million entries,
so this one needs a Postgres with its data on disk (about 9 GB). Run it on a machine you are not
working on: loading the entries keeps the CPU and the disk busy for several minutes.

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

`verify()` on one tenant with 1 000 000 entries and a signed checkpoint every 1 000:
**33.6 s**, about 30 000 entries per second. It reads the chain in pages of 1 000, the next page
while it checks the current one, and holds only one page in memory.

```bash
pnpm db:up && pnpm build && BENCH_ENTRIES=1000000 node packages/postgres/bench/verify.ts
```

## Purging

A year of entries, 1 000 000 a month in monthly partitions, all past retention, on the same
server and with Postgres's default settings (`work_mem` 4 MB):

| Step                                                          | Time    |
| ------------------------------------------------------------- | ------- |
| **`purge()`: 12 000 000 entries deleted, record signed**      | 67.2 s  |
| …finding what is past retention                               | 38.8 s  |
| …checking each month against the record, dropping the months  | 26.6 s  |
| Cleanup after: subject references and keys, batches of 10 000 | 368.3 s |

A month whose every entry is past retention is dropped whole, which takes milliseconds and is the
only moment the app's writes wait. The cleanup runs after, in transactions of under 2 seconds
each, and blocks nothing ([retention and purge](../privacy/retention.md)).

```bash
pnpm build && node packages/postgres/bench/purge.ts
```

It uses the same `docker run` as the query benchmark (about 9 GB), and loads the entries with
triggers off, so it needs a superuser, as the Docker image's user is.
