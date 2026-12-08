# HIPAA pack

```ts
import { hipaa } from 'auditeur/packs/hipaa';
```

The audit, access and authentication standards of the HIPAA Security Rule (45 CFR Part 164,
Subpart C), as evidence from the audit log. Paraphrased, not quoted. Not legal advice.

| Standard             | About                                 |
| -------------------- | ------------------------------------- |
| 164.312(b)           | Audit controls                        |
| 164.312(a)(1)        | Access control                        |
| 164.312(d)           | Person or entity authentication       |
| 164.308(a)(1)(ii)(D) | Information system activity review    |
| 164.308(a)(3)(ii)(C) | Termination procedures                |
| 164.308(a)(4)(ii)(C) | Access establishment and modification |
| 164.308(a)(5)(ii)(C) | Log-in monitoring                     |
| 164.308(a)(6)(ii)    | Response and reporting                |

- **Reads of health records** are the heart of audit controls, and only your app knows them.
  Define an access event (`access: true`) for every screen and API that shows them, copy the pack
  into your app, and add those actions to `164.312(b)`.
- **Retention:** at least `6y`. §164.316(b)(2)(i) keeps required documentation for six years;
  whether audit logs fall under it is debated, so the pack takes the safe reading.

Each standard's questions and limits are in the pack itself: `hipaa.controls`.
