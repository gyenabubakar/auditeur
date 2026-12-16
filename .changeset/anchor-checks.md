---
'auditeur': minor
'@auditeur/postgres': minor
---

`verifyBundle()` takes `anchors` and compares the bundle's checkpoints with their copies, so a bundle rewritten and signed again with the real key no longer passes (`anchor_disagrees`, `anchor_missing`, `checkpoint_missing`). `auditeur verify` takes `--anchor` (`s3://`, `r2://`, `file:` or an `https://` read URL), for a bundle and for the database.

An anchor that already holds a different copy of a checkpoint, as after a database restore, no longer blocks every later checkpoint: the sealer asks the anchor first, keeps its copy, records the receipt with `disagrees` (new column in `auditeur_anchor_receipts`), reports it in `anchorErrors`, and goes on. `health()` counts these per anchor in `disagrees` and warns, and `coverage()` reports them.
