import { Pool, types } from "pg";
import type { PoolClient, QueryResultRow } from "pg";

// BIGINT را به عدد تبدیل کن (مبالغ تومانی از 2^53 بزرگ‌تر نمی‌شوند)
types.setTypeParser(20, (v) => parseInt(v, 10));

const g = globalThis as unknown as { __pgPool?: Pool };

function createPool(): Pool {
  const p = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.PG_POOL_MAX) || 20,
    // بدون این، درخواستی که اتصال آزاد پیدا نکند برای همیشه معطل می‌ماند
    connectionTimeoutMillis: 10_000,
  });
  // قطع شدن یک اتصال بیکار (ریستارت دیتابیس) نباید کل پروسه را بیندازد
  p.on("error", (e) => console.error("[db] idle client error:", e.message));
  return p;
}

export const pool: Pool = g.__pgPool ?? createPool();
g.__pgPool = pool;

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pool.query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {}); // خطای اصلی گم نشود
    throw e;
  } finally {
    client.release();
  }
}
