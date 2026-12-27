# auditeur

Open-source audit logs for TypeScript, stored in your own Postgres, MySQL or SQLite: tamper-evident, verifiable,
built for SOC 2, ISO 27001, HIPAA and GDPR.

- **Typed events.** A ready-made catalog, or your own with `defineEvent()`. A typo or a wrong field is a compile
  error.
- **Written in your own transaction.** An entry commits with the change it records, or not at all.
- **Tamper-evident.** Entries are linked in a hash chain per tenant, with signed checkpoints and optional anchors.
- **Privacy-aware.** Personal data is encrypted, can be erased, and is hidden from readers who may not see it.
- **Ready for your users.** Query with filters, export, describe entries in 12 languages, and stream to a SIEM.

```bash
npm install auditeur @auditeur/postgres
```

```ts
import { drizzleAdapter } from '@auditeur/postgres/drizzle';
import { auditeur } from 'auditeur';
import { MemberRoleUpdated } from 'auditeur/events/members';

export const audit = auditeur({
  database: drizzleAdapter(db),
  events: { MemberRoleUpdated },
  keys: { kek: process.env.AUDITEUR_KEK! },
});

await db.transaction(async (tx) => {
  await tx.update(members).set({ role: 'admin' }).where(eq(members.id, id));
  await audit.log.MemberRoleUpdated({
    tx,
    target: { id },
    affectedUser: { id },
    changes: { before: { role: 'viewer' }, after: { role: 'admin' } },
  });
});
```

## Docs

- [Install and log your first entry](https://auditeur.gyen.dev/docs/getting-started/setup/)
- [How it works](https://auditeur.gyen.dev/docs/getting-started/how-it-works/)
- [The event catalog](https://auditeur.gyen.dev/docs/getting-started/catalog/)
- [Testing](https://auditeur.gyen.dev/docs/getting-started/testing/)
- [Reading the log](https://auditeur.gyen.dev/docs/reading/)
- [Integrity](https://auditeur.gyen.dev/docs/integrity/)
- [Privacy](https://auditeur.gyen.dev/docs/privacy/)
- [AI agents](https://auditeur.gyen.dev/docs/ai-agents/)
- [Integrations](https://auditeur.gyen.dev/docs/integrations/): better-auth, Stripe and Polar.

Postgres 15 to 18, through `pg` or Drizzle. Also [MySQL](https://auditeur.gyen.dev/docs/mysql/) 8 and 9 with
`@auditeur/mysql`, and [SQLite](https://auditeur.gyen.dev/docs/sqlite/) and Turso with `@auditeur/sqlite`. The core
runs on Node, Bun, Deno and Cloudflare Workers.

## License

MIT
