import { AsyncLocalStorage } from "node:async_hooks";
import { query, queryOne } from "./db";

export interface UserState {
  state: string | null;
  data: Record<string, unknown> | null;
}

/** چند هندلرِ پیام پشت‌سرهم state را می‌خوانند؛ در طول یک آپدیت فقط یک کوئری زده می‌شود */
const cache = new AsyncLocalStorage<Map<number, UserState>>();
export const withStateCache = <T>(fn: () => T): T => cache.run(new Map(), fn);

export async function getState(userId: number): Promise<UserState> {
  const hit = cache.getStore()?.get(userId);
  if (hit) return hit;
  const row = await queryOne<{ state: string | null; state_data: Record<string, unknown> | null }>(
    "SELECT state, state_data FROM users WHERE id=$1",
    [userId],
  );
  const value = { state: row?.state ?? null, data: row?.state_data ?? null };
  cache.getStore()?.set(userId, value);
  return value;
}

export async function setState(userId: number, state: string | null, data: Record<string, unknown> | null = null) {
  cache.getStore()?.delete(userId);
  await query("UPDATE users SET state=$2, state_data=$3 WHERE id=$1", [
    userId,
    state,
    data ? JSON.stringify(data) : null,
  ]);
}
