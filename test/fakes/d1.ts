// Cloudflare's D1 database for the unit tests: SQLite, which it is too, with the leaderboard's own tables.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Database } from '../../leaderboard/worker.ts';
import type { Query } from '../../tools/leaderboard.ts';

const MIGRATIONS = new URL('../../leaderboard/migrations/', import.meta.url);

/** An empty database, as the Worker has it (`db`) and as GitHub's jobs do (`query`). */
export function leaderboardDatabase(): { db: Database; query: Query } {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  const query: Query = async (sql, ...params) => sqlite.prepare(sql).all(...params) as Awaited<ReturnType<Query>>;
  const statement = (sql: string, values: (string | number)[]): ReturnType<Database['prepare']> => ({
    bind: (...bound) => statement(sql, bound),
    first: async <T>() => (sqlite.prepare(sql).get(...values) ?? null) as T | null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
  });
  return { db: { prepare: (sql) => statement(sql, []) }, query };
}
