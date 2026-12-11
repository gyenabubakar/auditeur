---
'auditeur': patch
'@auditeur/postgres': patch
---

An anchor whose credential can write but not read now gets its checkpoints: a failing `fetch` before `publish` counts as "copy unknown". The outbox warning in `health()` now says the oldest of the entries has waited over a minute, as only the oldest is known. `d` documents that it throws on `null` and `undefined`, and how to pick a sentence first.

The split-storage error no longer names CLI options that the command does not have: the API error lists `database` and `storage.log`, and `seal`, `verify` and the privacy commands say which of `--url` and `--log-url` to change. `npx auditeur health` names the database it reached and, on the app database of split storage, shows the outbox instead of unsealed entries.
