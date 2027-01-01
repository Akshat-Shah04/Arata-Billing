import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { billTitle, gstFacts, gstLines } from "../src/lib/gst.js";

const repo = path.resolve(import.meta.dirname, "../..");
const read = (f: string) => fs.readFileSync(path.join(repo, f), "utf8");

describe("licences and terms", () => {
  it("names every open-source part that is installed, with its version", () => {
    const text = read("client/public/legal/third-party-notices.txt");
    for (const side of ["server", "client"]) {
      const lock = JSON.parse(read(`${side}/package-lock.json`)).packages as Record<string, any>;
      const missing = Object.entries(lock).filter(([p, v]) => p.startsWith("node_modules/") && !v.dev && !v.optional && !v.devOptional).map(([p, v]) => `${p.split("node_modules/").pop()} ${v.version}`).filter((x) => !text.includes(x));
      expect(missing, "run: node installer/notices.mjs").toEqual([]);
    }
    for (const part of ["WinSW", "Noto Sans", "Node.js"]) expect(text).toContain(part);
  });
  it("has the same version everywhere, and texts for the installer without an open placeholder", () => {
    const v = JSON.parse(read("server/package.json")).version;
    expect(JSON.parse(read("client/package.json")).version).toBe(v);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "texts-"));
    for (const e of ["Standard", "Arata"]) {
      execFileSync(process.execPath, ["installer/texts.mjs", e, out], { cwd: repo });
      for (const f of ["terms.rtf", "info-before.rtf", "info-after.rtf", "legal/Terms of use.txt"]) {
        const t = fs.readFileSync(path.join(out, f), "utf8");
        expect(t).not.toContain("{{");
        if (f.endsWith("rtf")) expect([t.startsWith("{\\rtf1"), t.trimEnd().endsWith("}")]).toEqual([true, true]);
      }
      expect(fs.readFileSync(path.join(out, "terms.rtf"), "utf8")).toContain(v);
    }
    fs.rmSync(out, { recursive: true });
  });
});

describe("a bill with GST", () => {
  const org = { org_state: "Gujarat (24)", org_gstin: "24AAAFE1234F1Z6", sac_code: "9982" };
  it("is a tax invoice with the place of supply and the tax split as the law asks", () => {
    const d = { gst_rate_percent: 18, gst_paise: 18001, client_gstin: null };
    expect(billTitle(d)).toBe("TAX INVOICE");
    expect(gstLines(d, org)).toEqual([{ label: "CGST @ 9%", paise: 9000 }, { label: "SGST @ 9%", paise: 9001 }]);
    expect(gstFacts(d, org)).toEqual([["SAC", "9982"], ["Place of supply", "Gujarat (24)"], ["Reverse charge", "No"]]);
    const far = { ...d, client_gstin: "27AAAFE1234F1Z0" };
    expect(gstLines(far, org)).toEqual([{ label: "IGST @ 18%", paise: 18001 }]);
    expect(gstFacts(far, org)[1]).toEqual(["Place of supply", "Maharashtra (27)"]);
  });
  it("without GST it is a professional invoice and says nothing of it", () => {
    expect(billTitle({ gst_rate_percent: 0 })).toBe("PROFESSIONAL INVOICE");
    expect([gstLines({ gst_rate_percent: 0, gst_paise: 0 }, org), gstFacts({ gst_rate_percent: 0 }, org)]).toEqual([[], []]);
  });
});
