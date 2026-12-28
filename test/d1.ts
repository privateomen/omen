// D1 for tests: node:sqlite behind the few D1 calls the Worker uses, with the
// real migrations applied, so a query that does not fit the schema fails here.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const DIR = new URL('../migrations/', import.meta.url);

export function testDb(): D1Database {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(f, DIR), 'utf8'));
  const prepare = (text: string, args: any[] = []): any => ({
    bind: (...a: any[]) => prepare(text, a),
    first: async () => sql.prepare(text).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(text).all(...args) }),
    run: async () => ({ meta: { changes: Number(sql.prepare(text).run(...args).changes) } }),
  });
  return { prepare: (text: string) => prepare(text), batch: async (list: any[]) => Promise.all(list.map((s) => s.run())) } as unknown as D1Database;
}
