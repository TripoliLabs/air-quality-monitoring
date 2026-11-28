/**
 * Applies the migrations of both databases. Used by the production `migrate` image,
 * which ships only runtime dependencies (no drizzle-kit, no esbuild). It keeps
 * drizzle-kit's bookkeeping table (drizzle.__drizzle_migrations), so `pnpm migrate:*`
 * and this script see the same history.
 *
 *   APP_DB_URL=... TSDB_URL=... node dist/migrate.js
 */
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

async function apply(name: string, url: string | undefined, folder: string): Promise<void> {
  if (!url) throw new Error(`${name}: the database URL is not set`);
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), {
      migrationsFolder: join(__dirname, '..', 'migrations', folder),
    });
    console.log(`${name}: migrations applied`);
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  await apply('relational', process.env.APP_DB_URL, 'relational');
  await apply('telemetry', process.env.TSDB_URL, 'telemetry');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
