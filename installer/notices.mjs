// Writes client/public/legal/third-party-notices.txt: every open-source part that is installed with the software, with its licence.
// Run after changing a dependency (npm install in server and client first):   node installer/notices.mjs
// server/test/legal.test.ts fails while a part is missing from the file.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const parts = new Map();
for (const side of ["server", "client"]) {
  const list = execSync("npm ls --omit=dev --all --parseable", { cwd: path.join(repo, side), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").slice(1).filter(Boolean);
  for (const dir of list) {
    const p = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const licence = typeof p.license === "string" ? p.license : (p.license?.type ?? p.licenses?.map((l) => l.type ?? l).join(" or ") ?? "see its text");
    const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)([-.].*)?$/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
    const text = files.map((f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").trim()).join("\n\n");
    const author = typeof p.author === "string" ? p.author : p.author?.name;
    parts.set(`${p.name}@${p.version}`, { name: p.name, version: p.version, licence, author, text });
  }
}
// Parts that don't come from npm.
const fonts = fs.readFileSync(path.join(repo, "server/assets/fonts/OFL-LICENSE.txt"), "utf8").trim();
const winsw = fs.readFileSync(path.join(repo, "installer/winsw-license.txt"), "utf8").trim();
const all = [...parts.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
// The same licence text is printed once, under all the parts that use it.
const byText = new Map();
for (const p of all) {
  const key = p.text || `(no text) ${p.licence} ${p.author ?? ""}`;
  byText.set(key, [...(byText.get(key) ?? []), p]);
}
const line = "=".repeat(78);
const out = [
  "OPEN-SOURCE PARTS IN THIS SOFTWARE", "",
  "The software is built with the parts below. Each belongs to its authors and comes under its own licence, which is given here as it asks.",
  "Node.js, which runs the software, is installed beside it with its own LICENSE file in the folder \"node\".", "",
  ...all.map((p) => `  ${p.name} ${p.version}   ${p.licence}`),
  "  Node.js   MIT, with the licences of its own parts", "  (jszip is used here under the MIT licence, not the GPL.)", "  WinSW 2.12.0   MIT", "  Noto Sans   SIL Open Font License 1.1", "",
  line, "WinSW 2.12.0", line, winsw, "", line, "Noto Sans", line, fonts, "",
  ...[...byText.values()].flatMap((ps) => [line, ps.map((p) => `${p.name} ${p.version}`).join(", "), line,
    ps[0].text || `Licence: ${ps[0].licence}${ps[0].author ? `. By ${ps[0].author}` : ""}. The package has no licence text of its own; the usual text of that licence is under other parts here.`, ""]),
];
const file = path.join(repo, "client/public/legal/third-party-notices.txt");
fs.writeFileSync(file, out.join("\n"));
const odd = all.filter((p) => !/^\(?(MIT|ISC|BSD|Apache|0BSD|OFL|BlueOak|Unlicense|CC0|Python|Zlib|PostgreSQL|WTFPL)/i.test(p.licence));
console.log(`${all.length} parts, ${Math.round(fs.statSync(file).size / 1024)} KB.${odd.length ? ` Look at: ${odd.map((p) => `${p.name} (${p.licence})`).join(", ")}` : ""}`);
console.log(Object.entries(Object.groupBy(all, (p) => p.licence)).map(([k, v]) => `${k}: ${v.length}`).join("; "));
