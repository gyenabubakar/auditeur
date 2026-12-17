---
'@auditeur/svelte': minor
---

Fixes in the stream and audit log blocks. `AuditStreamsState.busy` is now a list of the IDs of the streams an action is running on (it was one ID or `null`), so finishing one action no longer frees the buttons of another stream. The stream status block no longer says every stream is delivering when streams are paused; the new `health.paused` text in `AuditTranslation` says so. Pressing Enter in the filter of the create form now submits it, and its filter error goes away once the filter is edited. An erased target shows as Hidden, and your `target` snippet is not called for it, like `user` for an erased person.
