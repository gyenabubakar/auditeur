import { AuditConfigError } from 'auditeur';
import { migrationId, processIo, sqlCommands } from 'auditeur/sql/cli';
import type { DatabaseCli } from 'auditeur/cli';
import type { StorageSide } from 'auditeur/sql';
import type { DatabaseKit, Io } from 'auditeur/sql/cli';
import { postgresAdapter } from '~/adapter/postgres-adapter.ts';
import { migrate } from '~/migrate.ts';
import { namesFor } from '~/sql/names.ts';
import { MIGRATIONS, rolesSql } from '~/sql/schema.ts';
import { connect } from './connect.ts';

/** Which of `@auditeur/postgres/drizzle/schema`'s tables each database's schema exports. */
const DRIZZLE_TABLES: Record<StorageSide | 'all', string> = {
  all: "export * from '@auditeur/postgres/drizzle/schema';",
  app: 'only auditeurMeta, auditeurKeys, auditeurCoalesce and auditeurIntake',
  log: 'every table but auditeurKeys, auditeurCoalesce and auditeurIntake',
};

const POSTGRES: DatabaseKit = {
  adapter: postgresAdapter,

  migrate: (driver, options) =>
    migrate(driver, {
      ...(options.schema === undefined ? {} : { schema: options.schema }),
      partition: options.partition ?? null,
      storage: options.storage ?? null,
    }),

  generate(options) {
    const drizzle = options.orm === 'drizzle';
    const partition = options.partition ?? null;
    const storage = options.storage ?? null;

    if (drizzle && partition !== null) {
      throw new AuditConfigError(
        'drizzle-kit cannot make partitioned tables: drop --orm or --partition',
      );
    }

    if (options.inline === true && options.roles !== true) {
      throw new AuditConfigError('--inline needs --roles');
    }

    const names = namesFor(options.schema ?? null);
    const pending = MIGRATIONS.filter((migration) => migration.version > (options.from ?? 0));
    const files = pending.map((migration) => {
      const id = migrationId(migration, storage);
      const extras = migration.extras(names, { partition, storage });

      if (drizzle) return { name: `${id}-triggers.sql`, sql: extras };

      return {
        name: `${id}.sql`,
        sql: `${migration.tables(names, { partition, storage })}\n${extras}`,
      };
    });

    if (options.roles === true) {
      files.push({
        name: storage === null ? 'auditeur-roles.sql' : `auditeur-roles-${storage}.sql`,
        sql: rolesSql(names, { inline: options.inline === true, storage }),
      });
    }

    return { files, next: drizzle ? drizzleSteps(storage) : '' };
  },
};

function drizzleSteps(storage: StorageSide | null): string {
  return `
Next, with drizzle-kit:
  1. Export the tables from your schema:  ${DRIZZLE_TABLES[storage ?? 'all']}
  2. npx drizzle-kit generate
  3. npx drizzle-kit generate --custom --name=auditeur-triggers
     and put the SQL written above in the migration.sql it creates
     (or run this again with --out set to that migration.sql)
  4. npx drizzle-kit migrate
`;
}

/** The database commands of the `auditeur` CLI, for Postgres. */
export function databaseCommands(io: Io = processIo(connect)): DatabaseCli {
  return sqlCommands(POSTGRES, io);
}
