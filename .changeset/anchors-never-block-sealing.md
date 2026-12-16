---
'auditeur': patch
---

A slow or hung anchor can no longer stop sealing. `startSealer()` now seals and signs checkpoints in one loop and sends copies to anchors in another, and `stop()` also ends a send in progress. The S3, R2 and webhook anchors time out each request after 10 seconds, and a run gives any anchor (also your own) at most 30 seconds for one copy and 60 seconds in all; the rest waits for the next run. `audit.seal()` still sends to anchors at the end of the run, within the same limits.
