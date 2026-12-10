# Compliance packs

A pack says which events and questions show that a control works. Packs are plain data: which
actions are evidence for each control, the questions an auditor asks as filters, and where the
log stops.

```ts
import { auditeur, defaultAlerts } from 'auditeur';
import { gdpr } from 'auditeur/packs/gdpr';
import { soc2 } from 'auditeur/packs/soc2';

const audit = auditeur({
  database,
  events,
  keys,
  alerts: defaultAlerts({ destination }),
  packs: [soc2, gdpr],
});
```

Auditeur ships four: [SOC 2](soc2.md), [ISO 27001](iso27001.md), [HIPAA](hipaa.md) and
[GDPR](gdpr.md).

**A pack is not a certification and not legal advice.** It points at evidence an audit log can
give. An auditor decides what is enough, and every control has things the log cannot show: each
pack lists them as `limits`. Standards are paraphrased, never quoted.

## What is checked at startup

`auditeur()` refuses to start when a pack:

- names an action that no registered event writes. The error lists them, and the
  [catalog](../catalog.md) module that defines them, if one does. A pack that points at events
  the log never writes would show zero rows, and look like evidence that nothing happened.
- has a question whose filter does not parse, or uses `created:` (the period sets it);
- expects an alert rule that is not in `alerts`.

It warns when a retention tier keeps one of a pack's events for less than the pack's
`retention.minimum`.

## Writing your own

The same type works for an internal policy, PCI DSS or a national standard:

```ts
import { definePack } from 'auditeur';

export const internal = definePack({
  id: 'internal',
  name: 'Our access policy',
  version: '1.0.0',
  source: { title: 'Access policy v3', note: 'Our own policy.' },
  retention: { minimum: '2y' },
  controls: [
    {
      id: 'AP-4',
      title: 'Admin rights are reviewed',
      asks: 'Every admin grant is approved by a second person.',
      events: ['member.role_updated'],
      evidence: [
        {
          question: 'Every role change',
          translations: { de: 'Jede Rollenänderung', fr: 'Chaque changement de rôle' },
          filter: 'action:member.role_updated',
        },
      ],
      limits: ['The log shows the grant, not the approval, unless the app logs it.'],
    },
  ],
});
```

`translations` is optional: the question in other languages, keyed by locale. `presetsOf(pack,
locale)` and an evidence report's `locale` pick from it, falling back as event labels do, then to
the English `question`. The built-in packs have their questions in all twelve languages of the
audit blocks.

To change a built-in pack, copy its file from `auditeur/packs` into your app and edit it: add the
access events of your own records to HIPAA's audit controls, for example. Give your copy its own
version.

See [Evidence](evidence.md) and [Coverage](coverage.md) for how packs are used.
