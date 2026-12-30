import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Db } from "../db/index.js";

/**
 * Fills in the name of the firm this copy was made for, from the firm.json that comes with its logo. Nothing else is taken
 * from the file: phone numbers, people's names, the address and the email are typed by the administrator in Setup. Only empty
 * settings are filled, and each version of the file is used once, so whatever is changed or emptied stays that way.
 */
const FILES = ["firm.json"];
const KEYS = ["org_name", "org_tagline"];

export async function applyFirmDetails(db: Db, dir: string | null): Promise<string[]> {
  if (!dir) return [];
  const filled: string[] = [];
  for (const name of FILES) {
    let text: string;
    let given: Record<string, unknown>;
    try {
      text = fs.readFileSync(path.join(dir, name), "utf8").replace(/^\uFEFF/, "");
      const d = JSON.parse(text);
      if (d.type !== "billing-software-firm-details") throw new Error("not a firm details file");
      given = d.settings ?? {};
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error(`${name} could not be used: ${(e as Error).message}`);
      continue;
    }
    const used = crypto.createHash("sha256").update(text).digest("hex");
    await db.tx(async (q) => {
      const key = `applied:${name}`;
      if ((await q.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [key])).rows[0]?.value === used) return;
      for (const k of KEYS) {
        const value = given[k];
        if (typeof value !== "string" || !value.trim() || value.length > 300) continue;
        const r = await q.query(
          "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE btrim(settings.value) = '' RETURNING key",
          [k, value.trim()],
        );
        if (r.rows.length) filled.push(k);
      }
      await q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, used]);
    });
  }
  return filled;
}
