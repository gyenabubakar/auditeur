import { processIo, simpleKit, sqlCommands } from 'auditeur/sql/cli';
import type { DatabaseCli } from 'auditeur/cli';
import type { Io } from 'auditeur/sql/cli';
import { sqliteAdapter } from '~/adapter/sqlite-adapter.ts';
import { migrate } from '~/migrate.ts';
import { MIGRATIONS } from '~/sql/schema.ts';
import { connect } from './connect.ts';

const SQLITE = simpleKit({
  name: 'SQLite',
  migrations: MIGRATIONS,
  adapter: sqliteAdapter,
  migrate,
});

/** The database commands of the `auditeur` CLI, for SQLite. */
export function databaseCommands(io: Io = processIo(connect)): DatabaseCli {
  return sqlCommands(SQLITE, io);
}
