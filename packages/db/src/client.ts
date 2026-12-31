import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Anything that can run queries: the pool or an open transaction. */
export type Executor = Database | Transaction;

export interface DatabaseHandle {
  db: Database;
  close: () => Promise<void>;
}

export function connectDatabase(url: string, max = 10): DatabaseHandle {
  const pool = new pg.Pool({ connectionString: url, max });
  // An idle client losing its connection must not crash the process.
  pool.on('error', (error) => console.error('postgres pool error:', error.message));
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));

export async function migrateDatabase(db: Database, folder = process.env.FLOWFORGE_MIGRATIONS ?? MIGRATIONS) {
  await migrate(db, { migrationsFolder: folder });
}

export const createId = (prefix: string): string => `${prefix}_${randomBytes(12).toString('base64url')}`;
