import fs from "node:fs";

/** This program's version, from server/package.json (next to both src and dist, and copied by the installer). */
export const VERSION: string = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
