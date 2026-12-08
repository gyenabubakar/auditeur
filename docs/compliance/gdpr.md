# GDPR pack

```ts
import { gdpr } from 'auditeur/packs/gdpr';
```

The mechanisms an audit log gives evidence for under the GDPR (Regulation (EU) 2016/679).
Paraphrased, not quoted. It does not make processing lawful, and it is not legal advice.

| Article | About                            |
| ------- | -------------------------------- |
| Art. 15 | Right of access                  |
| Art. 17 | Right to erasure                 |
| Art. 30 | Records of processing activities |
| Art. 32 | Security of processing           |

- **Access and erasure** use Auditeur's own [subject export](../privacy/requests.md) and
  erasure, which write `audit_log.subject_exported` and `data.erased`, with signed erasure
  certificates.
- **Art. 30** asks for a register the organisation writes. The log is not that register; it can
  only show some processing as it happens.
- **No minimum retention.** The GDPR asks you to keep personal data no longer than needed: choose
  tiers that fit, and let [retention](../privacy/retention.md) purge the rest.

Each article's questions and limits are in the pack itself: `gdpr.controls`.
