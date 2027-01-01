import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Where each file of routes is mounted (src/app.ts). */
const MOUNT: Record<string, string> = {
  auth: "/api/auth", clients: "/api/clients", computers: "/api/office/computers", clientGroups: "/api/client-groups", reports: "/api/reports", services: "/api/services", bills: "/api/bills",
  exports: "/api/exports", payments: "/api", money: "/api", work: "/api", office: "/api", desk: "/api/desk", books: "/api", security: "/api", attend: "/api/attend", receipts: "/api", creditNotes: "/api", documents: "/api", mailSettings: "/api/settings/mail", settings: "/api/settings",
  clientFiles: "/api/client-files", backup: "/api/backup", reminders: "/api/reminders", setup: "/api/setup", tally: "/api/tally", payroll: "/api/payroll", users: "/api/users", visits: "/api/visits",
};
/** Routes written once in a loop for two things. */
const LOOPS: Record<string, string[]> = { "${kind}": ["logo", "mark"], "${path}": ["clients", "bills"] };

export interface Route { method: string; path: string; file: string }

/** Every function the server offers, read from the code itself, so a new one can't be forgotten. */
export function allRoutes(): Route[] {
  const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
  const routes: Route[] = [];
  for (const f of fs.readdirSync(path.join(src, "routes"))) {
    const file = f.replace(/\.ts$/, "");
    if (!MOUNT[file]) throw new Error(`routes/${f} is new: add where it is mounted to MOUNT in test/routes.ts`);
    for (const m of fs.readFileSync(path.join(src, "routes", f), "utf8").matchAll(/router\.(get|post|put|patch|delete)\(\s*["`]([^"`]+)["`]/g)) {
      const loop = Object.keys(LOOPS).find((k) => m[2].includes(k));
      for (const p of loop ? LOOPS[loop].map((v) => m[2].replace(loop, v)) : [m[2]]) routes.push({ method: m[1].toUpperCase(), path: MOUNT[file] + (p === "/" ? "" : p), file });
    }
  }
  for (const m of fs.readFileSync(path.join(src, "app.ts"), "utf8").matchAll(/app\.(get|post)\("(\/api[^"]*)"/g)) routes.push({ method: m[1].toUpperCase(), path: m[2], file: "app" });
  return routes;
}
