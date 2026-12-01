import postgres from 'postgres';
import { env } from './env';

export interface Queryable {
  query<T = any>(text: string, params?: any[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
}

let current: Db | null = null;
export const setDb = (d: Db | null) => { current = d; };

export function getDb(): Db {
  if (current) return current;
  const url = env().DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 15 });
  current = {
    query: (t, p) => sql.unsafe(t, p ?? []) as unknown as Promise<any[]>,
    tx: (fn) => sql.begin((s) => fn({ query: (t, p) => s.unsafe(t, p ?? []) as unknown as Promise<any[]> })) as Promise<any>,
  };
  return current;
}

/** Adapter for PGlite (tests). */
export function pgliteDb(pg: any): Db {
  return {
    query: async (t, p) => (await pg.query(t, p ?? [])).rows,
    tx: (fn) => pg.transaction((s: any) => fn({ query: async (t: string, p?: any[]) => (await s.query(t, p ?? [])).rows })),
  };
}

export const json = (v: unknown) => JSON.stringify(v);
