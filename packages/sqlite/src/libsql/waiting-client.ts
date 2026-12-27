import type {
  Client,
  InArgs,
  InStatement,
  ResultSet,
  Transaction,
  TransactionMode,
} from '@libsql/client';
import { beginWrite, whenFree } from './begin-write.ts';

/** Comments and spaces before a statement. */
const LEADING = /^(\s+|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)*/;

/** Text, quoted names and comments: a word such as `insert` in them writes nothing. */
const QUOTED = /'[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g;

/** The pragmas that write to the file and can run in a transaction. */
const WRITING_PRAGMA = /^pragma\s+(\w+\.)?(user_version|application_id)\s*[=(]/i;

/**
 * Whether a statement may write. A vacuum and the other pragmas do not count: they cannot run
 * in a transaction, or do nothing there.
 */
function writes(sql: string): boolean {
  const statement = sql.replace(LEADING, '');

  if (/^with\b/i.test(statement)) {
    return /\b(insert|update|delete|replace\s+into)\b/i.test(statement.replace(QUOTED, ' '));
  }

  if (WRITING_PRAGMA.test(statement)) return true;

  return !/^(select|values|pragma|vacuum|explain|attach|detach)\b/i.test(statement);
}

/**
 * Your client for a database file, whose writes wait for each other for up to 5 seconds instead
 * of failing with `SQLITE_BUSY`. Use it for your app's own queries, also with
 * `drizzle({ client })`: in `@libsql/client` 0.18, a write that finds the file busy spoils its
 * connection, and later writes on that connection are lost, some without an error.
 *
 * `transaction()`, `batch()` and `execute()` wait. `migrate()` and `executeMultiple()` do not:
 * they fail at once when the file is busy.
 */
export function waitingClient(client: Client): Client {
  if (client.protocol !== 'file') return client;

  async function inTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    const tx = await beginWrite(client);

    try {
      const result = await fn(tx);

      await tx.commit();

      return result;
    } finally {
      tx.close();
    }
  }

  const waiting: Partial<Client> = {
    transaction: (mode: TransactionMode = 'write') =>
      mode === 'write' ? beginWrite(client) : client.transaction(mode),

    batch(statements, mode) {
      if (mode === 'read') return client.batch(statements, mode);

      return inTransaction((tx) => tx.batch(statements as InStatement[]));
    },

    execute(statement: InStatement | string, args?: InArgs): Promise<ResultSet> {
      const full = typeof statement === 'string' ? { sql: statement, args: args ?? [] } : statement;

      if (writes(full.sql)) return inTransaction((tx) => tx.execute(full));

      return whenFree(() => client.execute(full));
    },
  };

  return new Proxy(client, {
    get(target, name) {
      const own = waiting[name as keyof Client];

      if (own !== undefined) return own;

      const value: unknown = Reflect.get(target, name, target);

      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
