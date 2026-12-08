import { describeAdapterConformance } from 'auditeur/adapter-tests';
import { describe } from 'vitest';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import type { SchemaOptions } from '~/sql/schema.ts';
import { DATABASES, scratch } from './support/databases.ts';
import { pgTamper } from './support/tamper.ts';
import type { Binding, Placement } from './support/databases.ts';

interface Variant {
  binding: Binding;
  placement: Placement;
  partition?: SchemaOptions['partition'];
}

const VARIANTS: Variant[] = [
  { binding: 'pg', placement: 'search_path' },
  { binding: 'pg', placement: 'schema' },
  { binding: 'drizzle', placement: 'search_path' },
  { binding: 'drizzle', placement: 'schema' },
  { binding: 'pg', placement: 'schema', partition: 'monthly' },
];

describe.skipIf(DATABASES.length === 0)('Postgres conformance', () => {
  for (const database of DATABASES) {
    for (const variant of VARIANTS) {
      const label = [
        database.name,
        variant.binding,
        variant.placement,
        variant.partition === undefined ? '' : 'partitioned',
      ]
        .filter((part) => part !== '')
        .join(', ');

      describeAdapterConformance(label, async () => {
        const db = await scratch(database, { ...variant, partition: variant.partition ?? null });
        const adapter = postgresAdapter(db.driver, db.options);

        return {
          adapter,
          transaction: (fn) => db.transaction(fn),
          tamper: pgTamper(db.admin, adapter.names),
          close: () => db.close(),
        };
      });
    }
  }
});
