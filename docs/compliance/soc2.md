# SOC 2 pack

```ts
import { soc2 } from 'auditeur/packs/soc2';
```

The logical access and system operations criteria of the AICPA Trust Services Criteria, as
evidence from the audit log. Paraphrased, not quoted. Not a certification, not legal advice.

| Control | About                                                |
| ------- | ---------------------------------------------------- |
| CC6.1   | Sign-in and how people sign in                       |
| CC6.2   | Giving and removing access                           |
| CC6.3   | Least privilege, and every change to it              |
| CC6.4   | Physical access: no evidence in the log              |
| CC6.5   | Disposing of physical assets: no evidence in the log |
| CC6.6   | Access from outside the system                       |
| CC6.7   | Moving data out                                      |
| CC7.1   | Risky configuration changes                          |
| CC7.2   | Unusual activity                                     |
| CC7.3   | Deciding what is an incident                         |
| CC7.4   | Responding to incidents                              |

- **Changes and refusals:** questions about changes count only those that went through
  (`outcome:allowed`); refused attempts have their own questions.
- **Floods:** failed sign-ins and refused API calls may be [coalesced](../delivery/alerts.md#coalescing),
  so their counts are lower than the attempts during a flood.
- **Retention:** at least `1y` for its events. SOC 2 sets no fixed period; one year covers a
  type II audit period.
- **Alerts:** it expects `admin-granted`, `mfa-disabled`, `api-key-scope-widened` and
  `impersonation-used` from `defaultAlerts()`.
- **Events:** from the catalog's `auth`, `members`, `api-keys`, `workspace`, `data` and
  `incident` modules, and the impersonation actor type.
- **Rare events:** `incident.*` and `auth.sso_enabled` may go months with
  no entry. List them in `coverage({ rare })`.

Each control's questions and limits are in the pack itself: `soc2.controls`, or
`node_modules/auditeur/dist/packs/soc2.js`.
