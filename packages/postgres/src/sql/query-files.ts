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

/** The adapter's queries, by file. Each renders a named query for a set of table names. */
export const DELIVERY = queries(delivery);
export const HEALTH = queries(health);
export const INTEGRITY = queries(integrity);
export const KEYS = queries(keys);
export const LIFECYCLE = queries(lifecycle);
export const MIGRATE = queries(migrate);
export const READ = queries(read);
export const SEAL = queries(seal);
export const WRITE = queries(write);
