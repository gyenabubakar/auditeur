---
'auditeur': patch
---

A slow or hung anchor can no longer stop sealing. `startSealer()` now seals and signs checkpoints in one loop and sends copies to anchors in another, and `stop()` stops waiting for a send in progress; it does not cancel it. The S3, R2 and webhook anchors time out each request after 10 seconds, and a run gives any anchor (also your own) at most 30 seconds for one copy and starts no new copy after 60 seconds, so a copy started just before that can run up to 30 seconds longer; the rest waits for the next run. `audit.seal()` still sends to anchors at the end of the run, within the same limits.
