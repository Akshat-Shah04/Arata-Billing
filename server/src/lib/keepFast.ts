import type { Db } from "../db/index.js";

/**
 * The embedded database has no helper in the background that counts its rows, as a full PostgreSQL has. Without those counts it
 * guesses, and a search in 6,000 bills took 1.6 seconds instead of 0.03. So it is told to count: at the start, and every hour.
 */
export async function countRows(db: Db): Promise<void> {
  await db.exec("VACUUM (ANALYZE)");
}
export function keepFast(db: Db): void {
  const go = () => void countRows(db).catch((e: Error) => console.error("counting rows:", e.message));
  setTimeout(go, 3_000).unref();
  setInterval(go, 60 * 60 * 1000).unref();
}
