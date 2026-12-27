import { AuditConfigError } from '~/errors.ts';
import type { SqlDriver } from '~/sql/executor.ts';
import type { MigrateResult, Migration, SchemaOptions } from '~/sql/migrations.ts';
import type { SqlAdapter } from '~/sql/sql-adapter.ts';
import { migrationId } from './commands.ts';
import type { DatabaseKit } from './commands.ts';

const POSTGRES_ONLY = ['schema', 'partition', 'orm', 'roles', 'inline'];

export interface SimpleDatabase {
  /** Such as `MySQL`, for messages. */
  name: string;
  migrations: readonly Migration[];
  adapter(driver: SqlDriver<unknown>): SqlAdapter<unknown>;
  migrate(driver: SqlDriver<unknown>, options: SchemaOptions): Promise<MigrateResult>;
}

/** The kit of a database without schemas, partitions or roles: it refuses their options. */
export function simpleKit(database: SimpleDatabase): DatabaseKit {
  function refuse(options: object): void {
    const given = POSTGRES_ONLY.find(
      (name) => (options as Record<string, unknown>)[name] !== undefined,
    );

    if (given !== undefined) {
      throw new AuditConfigError(`--${given} is for Postgres, not ${database.name}`);
    }
  }

  return {
    adapter(driver, options) {
      refuse(options);

      return database.adapter(driver);
    },

    async migrate(driver, options) {
      refuse(options);

      return database.migrate(driver, { storage: options.storage ?? null });
    },

    generate(options) {
      refuse(options);

      const { storage = null } = options as SchemaOptions;
      const files = database.migrations
        .filter((migration) => migration.version > (options.from ?? 0))
        .map((migration) => ({
          name: `${migrationId(migration, storage)}.sql`,
          sql: migration.sql({ storage }),
        }));

      return { files, next: '' };
    },
  };
}
