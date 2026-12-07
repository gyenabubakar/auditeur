import { pgTable, text } from 'drizzle-orm/pg-core';

// Auditeur's tables, so drizzle-kit creates and upgrades them with the app's own.
export * from '@auditeur/postgres/drizzle/schema';

export const members = pgTable('members', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  role: text('role', { enum: ['viewer', 'editor', 'admin'] }).notNull(),
});
