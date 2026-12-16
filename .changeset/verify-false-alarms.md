---
'auditeur': patch
'@auditeur/postgres': patch
---

`verify()` no longer reports problems that are not there. A purge that commits during the check is not reported as `event_missing`, and a checkpoint signed during the check is not reported as `chain_truncated`. An anchor that cannot be read is reported in `notes` ("could not be read, so it was not checked") and does not throw. `checkpoint_overdue` is judged by the sealer's `checkpoints` option, so an instance that has neither `checkpoints` nor `signing.current` does not check it and says so in `notes`; give a verifying instance the same `checkpoints` as the sealer. The CLI has `--checkpoint-every` and `--checkpoint-max-age` on `verify` for the same reason (without them, no overdue check), and `seal` has `--checkpoint-max-age`.
