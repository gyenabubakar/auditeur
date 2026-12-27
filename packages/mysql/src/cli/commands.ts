import { processIo, simpleKit, sqlCommands } from 'auditeur/sql/cli';
import type { DatabaseCli } from 'auditeur/cli';
import type { Io } from 'auditeur/sql/cli';
import { mysqlAdapter } from '~/adapter/mysql-adapter.ts';
import { migrate } from '~/migrate.ts';
import { MIGRATIONS } from '~/sql/schema.ts';
import { connect } from './connect.ts';

const MYSQL = simpleKit({ name: 'MySQL', migrations: MIGRATIONS, adapter: mysqlAdapter, migrate });

/** The database commands of the `auditeur` CLI, for MySQL. */
export function databaseCommands(io: Io = processIo(connect)): DatabaseCli {
  return sqlCommands(MYSQL, io);
}
