---
'auditeur': patch
---

A throwing `onError` hook no longer stops `startDelivery()`, `startForwarder()` or the sealer. `defaultAlerts()` rules `admin-granted`, `mfa-disabled` and `api-key-scope-widened` no longer fire on denied entries. An alert rule with an invalid filter now fails at startup with an error naming the rule. `seal()`, `startSealer()`, `deliver()`, `startDelivery()`, `forward()` and `startForwarder()` refuse a `limit` that is not a whole number of 1 or more. Before, `deliver({ limit: 0 })` moved each stream past its entries without sending them, and `startSealer({ limit: 0 })` ran without pause.
