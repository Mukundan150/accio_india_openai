import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { config } from '../config.js';
import { redact } from '../security/log.js';

export type Query = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  query: Query;
  /** Runs fn atomically: any thrown error rolls everything back. */
  tx<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Supabase Postgres (or any Postgres) through DATABASE_URL. */
function postgres(url: string): Db {
  // Without time limits an unreachable database would leave requests hanging for ever.
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 10_000, query_timeout: 30_000 });
  // Without this handler, a dropped idle connection would crash the process. The pool reconnects.
  pool.on('error', (error) => console.error('Idle database connection lost:', redact(error.message)));
  return {
    query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
    async tx(fn) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('begin');
        const result = await fn(async (sql, params) => (await client.query(sql, params as any[])).rows);
        await client.query('commit');
        return result;
      } catch (error) {
        // A connection that cannot roll back is thrown away, and the first error is the one reported.
        await client.query('rollback').catch(() => (broken = true));
        throw error;
      } finally {
        client.release(broken);
      }
    },
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
  };
}

/** Embedded Postgres for local development and tests. `memory://` keeps nothing on disk. */
function embedded(dir: string): Db {
  if (!dir.startsWith('memory://')) mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir);
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (fn) =>
      lite.transaction(async (t) => fn(async (sql, params) => (await t.query(sql, params as any[])).rows as any[])) as any,
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
  };
}

export let db: Db;

export async function initDb(dir = config.pgliteDir): Promise<Db> {
  // An explicit in-memory database is always honoured, so tests cannot reach a real one.
  db = config.databaseUrl && !dir.startsWith('memory://') ? postgres(config.databaseUrl) : embedded(dir);
  const migrations = join(root, 'supabase/migrations');
  for (const file of readdirSync(migrations).sort()) {
    await db.exec(readFileSync(join(migrations, file), 'utf8'));
  }
  return db;
}

/** Idempotent: upserts the catalogue by its original IDs, values unchanged. */
export async function seedCatalogue(): Promise<{ restaurants: number; dishes: number }> {
  const read = (name: string) => readFileSync(join(root, 'dataset', name), 'utf8');
  await db.tx(async (q) => {
    await q(
      `insert into restaurants
       select * from json_populate_recordset(null::restaurants, $1::json)
       on conflict (id) do update set name=excluded.name, city=excluded.city, cuisine=excluded.cuisine,
         description=excluded.description, lat=excluded.lat, lng=excluded.lng, rating=excluded.rating,
         open_hours=excluded.open_hours, is_open=excluded.is_open, price_band=excluded.price_band`,
      [read('restaurants.json')],
    );
    await q(
      `insert into dishes
       select * from json_populate_recordset(null::dishes, $1::json)
       on conflict (id) do update set restaurant_id=excluded.restaurant_id, name=excluded.name,
         veg_type=excluded.veg_type, jain_friendly=excluded.jain_friendly, spice_level=excluded.spice_level,
         allergens=excluded.allergens, price=excluded.price, prep_minutes=excluded.prep_minutes, rating=excluded.rating`,
      [read('dishes.json')],
    );
  });
  const [counts] = await db.query(
    'select (select count(*)::int from restaurants) as restaurants, (select count(*)::int from dishes) as dishes',
  );
  return counts;
}
