import { AuditConfigError } from 'auditeur';
import type { SqlDriver } from 'auditeur/sql';
import type { Connection } from 'auditeur/sql/cli';

/** Connects with the app's `@libsql/client`, an optional peer dependency. */
export async function connect(url: string): Promise<Connection> {
  const libsql = await import('@libsql/client').catch(() => null);

  if (libsql === null) {
    throw new AuditConfigError('Install @libsql/client: the CLI connects with it');
  }

  const { libsqlDriver } = await import('~/libsql/libsql-adapter.ts');
  const client = libsql.createClient({ url });

  return {
    driver: libsqlDriver(client) as SqlDriver<unknown>,
    close: async () => client.close(),
  };
}
