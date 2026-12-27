import type { Op, Queries } from 'auditeur/sql';
import delivery from './queries/delivery.sql?raw';
import health from './queries/health.sql?raw';
import integrity from './queries/integrity.sql?raw';
import keys from './queries/keys.sql?raw';
import lifecycle from './queries/lifecycle.sql?raw';
import migrate from './queries/migrate.sql?raw';
import read from './queries/read.sql?raw';
import seal from './queries/seal.sql?raw';
import write from './queries/write.sql?raw';
import { queries } from './render.ts';
import type { Names } from './names.ts';

/** The adapter's queries, by file. Each renders a named query for a set of table names. */
export const QUERIES: Record<Op['file'], Queries<Names>> = {
  delivery: queries(delivery),
  health: queries(health),
  integrity: queries(integrity),
  keys: queries(keys),
  lifecycle: queries(lifecycle),
  read: queries(read),
  seal: queries(seal),
  write: queries(write),
};

export const MIGRATE = queries(migrate);
