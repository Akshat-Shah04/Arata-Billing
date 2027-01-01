import type { Db, Queryable } from "../db/index.js";
import { VERSION } from "./version.js";

/**
 * Is there a newer version? Once a day the software reads one public address that gives the newest version's number. It is
 * either GitHub's answer about the project's latest release (tag_name, html_url), which needs no upkeep, or a small file:
 *   { "version": "0.7.0", "note": "What is new, in a sentence", "url": "https://..." }
 * It only reads; nothing about this firm is sent, and nothing is installed by itself. Without an address it does nothing.
 */
export interface UpdateState { on: boolean; current: string; latest: string | null; newer: boolean; note: string | null; url: string | null; checked_at: string | null }
const parts = (v: string) => v.split(".").map(Number);
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
const KEY = "update_seen";

export async function updateState(q: Queryable, url: string | null): Promise<UpdateState> {
  const v = (await q.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [KEY])).rows[0]?.value;
  const s = v ? JSON.parse(v) : {};
  return { on: !!url, current: VERSION, latest: s.latest ?? null, newer: !!url && !!s.latest && isNewer(s.latest, VERSION), note: s.note ?? null, url: s.url ?? null, checked_at: s.checked_at ?? null };
}
export async function checkForUpdate(db: Db, url: string | null, get: typeof fetch = fetch): Promise<UpdateState> {
  if (url) {
    try {
      const r = await get(url, { signal: AbortSignal.timeout(15_000), redirect: "follow" });
      const j = r.ok ? ((await r.json()) as any) : null;
      if (j && typeof j.tag_name === "string") Object.assign(j, { version: j.tag_name.replace(/^v/, ""), note: null, url: j.html_url });
      if (typeof j?.version === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(j.version)) {
        const seen = { latest: j.version, note: typeof j.note === "string" ? j.note.slice(0, 300) : null, url: typeof j.url === "string" && /^https:\/\//.test(j.url) ? j.url.slice(0, 300) : null, checked_at: new Date().toISOString() };
        await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [KEY, JSON.stringify(seen)]);
      }
    } catch { /* no internet today: the next try is tomorrow */ }
  }
  return updateState(db, url);
}
export function startUpdateSchedule(db: Db, url: string | null): void {
  if (!url) return;
  const go = () => void checkForUpdate(db, url).catch(() => {});
  setTimeout(go, 60_000).unref();
  setInterval(go, 24 * 60 * 60 * 1000).unref();
}
