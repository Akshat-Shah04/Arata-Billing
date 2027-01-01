// Turns the installer's plain texts into the formatted pages setup shows (RTF), with the name and version put in.
//   node installer/texts.mjs <Standard|Arata> <folder to write to>
// Terms come from client/public/legal/terms.txt, the same file the software itself shows under Settings.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [edition = "Standard", out = path.join(here, "staging")] = process.argv.slice(2);
const own = edition === "Arata" ? path.join(here, "arata") : here;
const legal = path.join(here, "../client/public/legal");
const name = edition === "Arata" ? "Arata Billing" : "Billing Software";
const version = JSON.parse(fs.readFileSync(path.join(here, "../server/package.json"), "utf8")).version;
const fill = (t) => t.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replaceAll("{{APP}}", name).replaceAll("{{VERSION}}", version);

const esc = (s) => s.replace(/[\\{}]/g, "\\$&").replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0) > 32767 ? c.charCodeAt(0) - 65536 : c.charCodeAt(0)}?`);
// Older texts shout their headings; here the size does that.
const calm = (s) => (s === s.toUpperCase() ? (s[0] + s.slice(1).toLowerCase()).replace(/billing software/gi, "Billing Software").replace(" - ", ": ") : s);
const H1 = (s) => `\\pard\\sa160\\cf1\\b\\fs32 ${esc(calm(s))}\\b0\\cf0\\par`;
const H2 = (s) => `\\pard\\sb200\\sa60\\keepn\\cf1\\b\\fs23 ${esc(calm(s))}\\b0\\cf0\\par`;
const P = (s) => `\\pard\\sa100\\sl264\\slmult1\\fs21 ${esc(s)}\\par`;
const LI = (mark, s) => `\\pard\\sa70\\li380\\fi-300\\tx380\\sl264\\slmult1\\fs21 ${mark}\\tab ${esc(s)}\\par`;

/** A line underlined with = or - is a heading, or any short line at the margin in the legal texts. " * " and " 1. " start points. */
function rtf(text, marginIsHeading) {
  const lines = fill(text).split("\n"), body = [];
  let run = null; // [how to write it, the words so far]
  const flush = () => { if (run) body.push(run[0](run[1])); run = null; };
  lines.forEach((l, i) => {
    if (/^(=+|-+)$/.test(l.trim()) && l.trim()) return;
    const under = lines[i + 1]?.trim() ?? "";
    let m;
    if (!l.trim()) flush();
    else if (/^=+$/.test(under)) { flush(); body.push(H1(l.trim())); }
    else if (/^-+$/.test(under)) { flush(); body.push(H2(l.trim())); }
    else if (marginIsHeading && i === 0) { body.push(H1(`${name}: terms of use`)); }
    else if (marginIsHeading && i === 1) { /* the name is in the heading */ }
    else if (marginIsHeading && /^\d+\. /.test(l)) { flush(); body.push(H2(l.trim())); }
    else if ((m = /^\s+[*\u2022] (.*)$/.exec(l))) { flush(); run = [(s) => LI("\\u8226?", s), m[1]]; }
    else if ((m = /^\s+(\d+)\. (.*)$/.exec(l))) { flush(); const n = m[1]; run = [(s) => LI(`${n}.`, s), m[2]]; }
    else if (run) run[1] += ` ${l.trim()}`;
    else run = [P, l.trim()];
    // A short line ends there: an address or a command stays on its own line.
    if (run && l.trim() && l.trim().length < 46 && !marginIsHeading) flush();
  });
  flush();
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Segoe UI;}}{\\colortbl;\\red20\\green35\\blue58;}\\viewkind4\\uc1\\f0\n${body.join("\n")}\n}`;
}
fs.mkdirSync(path.join(out, "legal"), { recursive: true });
fs.writeFileSync(path.join(out, "terms.rtf"), rtf(fs.readFileSync(path.join(legal, "terms.txt"), "utf8"), true));
for (const f of ["info-before", "info-after"]) fs.writeFileSync(path.join(out, `${f}.rtf`), rtf(fs.readFileSync(path.join(own, `${f}.txt`), "utf8"), false));
// Beside the program too, so they can be read without opening it.
for (const [from, to] of [["terms", "Terms of use"], ["privacy", "Your clients' data".replace("'", "")], ["third-party-notices", "Open-source parts"]])
  fs.writeFileSync(path.join(out, "legal", `${to}.txt`), fill(fs.readFileSync(path.join(legal, `${from}.txt`), "utf8")).replaceAll("\n", "\r\n"));
console.log(`${edition}: terms, before, after and legal texts for version ${version}`);
