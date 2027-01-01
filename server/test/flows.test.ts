import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { backupBeforeUpdate } from "../src/lib/backups.js";
import { createClientFiles } from "../src/lib/clientFiles.js";
import { applyFirmDetails } from "../src/lib/firmDetails.js";
import { addDays, fyStartOf, todayISO } from "../src/lib/fy.js";
import type { Mail } from "../src/lib/mailer.js";
import { readShapes } from "../src/lib/picture.js";
import { administrators, recoverAdmin } from "../src/lib/recoverAdmin.js";
import { dueClients } from "../src/lib/reminders.js";
import { VERSION } from "../src/lib/version.js";
import { allRoutes } from "./routes.js";

/**
 * The process flows of docs/flows.md, walked from end to end: every function in every state it can be in. After each step
 * the same money is added up in every place that shows it (bill, list, totals, statement, fees report, reminders, CSV,
 * Tally), and all of them have to agree.
 */

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string) => fs.readFileSync(path.join(repo, f), "utf8");
const RS = 100;
const today = todayISO();
const ALL = "from=1990-04-01&to=2098-12-31";
const options = { name: "Arata Associates LLP", singleAdmin: true, payroll: true, documentStyle: "letterhead" as const };

let db: Db;
let api: ReturnType<typeof request>;
let admin = "";
let folder = "";
const sent: Mail[] = [];
const mailer = { async send(m: Mail) { sent.push(m); } };
const call = (method: string, url: string, body?: object, token = admin) => {
  const r = (api as any)[method.toLowerCase()](url).set(token ? { Authorization: `Bearer ${token}` } : {});
  return body === undefined ? r : r.send(body);
};
const ok = async (method: string, url: string, body?: object) => {
  const r = await call(method, url, body);
  expect(r.status, `${method} ${url} ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
};
const get = (url: string) => ok("GET", url);

async function open(target: Db) {
  await target.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'The Admin', 'admin') ON CONFLICT DO NOTHING", [await bcrypt.hash("first-password", 4)]);
  await target.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('asha', $1, 'Asha', 'staff') ON CONFLICT DO NOTHING", [await bcrypt.hash("first-password", 4)]);
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "flows-"));
  api = request(createApp(target, createClientFiles(target, folder), undefined, mailer, options));
  admin = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
}

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  await open(db);
  await ok("PUT", "/api/settings", { org_name: "Arata Associates LLP", org_state: "Gujarat (24)", bank_name: "HDFC Bank", gst_enabled: true, org_gstin: "24AAAFE1234F1Z6", gst_rate_percent: 18 });
});
afterAll(async () => { await db.close(); });

/* ---- Tally files, read back ------------------------------------------------ */

interface Voucher { type: string; number: string; id: string; narration: string; date: string; entries: { ledger: string; amount: number; yes: boolean }[] }
const unx = (s: string) => s.replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const paise = (s: string) => Math.round(Number(s) * 100);
function readVouchers(xml: string): Voucher[] {
  return [...xml.matchAll(/<VOUCHER REMOTEID="([^"]+)"[\s\S]*?<\/VOUCHER>/g)].map((m) => ({
    id: m[1],
    type: /<VOUCHERTYPENAME>([^<]+)/.exec(m[0])![1],
    number: unx(/<VOUCHERNUMBER>([^<]+)/.exec(m[0])![1]),
    narration: unx(/<NARRATION>([^<]*)/.exec(m[0])![1]),
    date: /<DATE>(\d{8})/.exec(m[0])![1],
    entries: [...m[0].matchAll(/<ALLLEDGERENTRIES\.LIST><LEDGERNAME>([^<]+)<\/LEDGERNAME><ISDEEMEDPOSITIVE>(Yes|No)<\/ISDEEMEDPOSITIVE><AMOUNT>([-\d.]+)/g)]
      .map((e) => ({ ledger: unx(e[1]), yes: e[2] === "Yes", amount: -paise(e[3]) })), // back to debit positive
  }));
}
const xml = async (kind: "masters" | "vouchers", range = ALL) => {
  const r = await call("GET", `/api/tally/${kind}.xml?${range}`).buffer(true).parse((res: any, cb: any) => { let s = ""; res.on("data", (c: Buffer) => (s += c)); res.on("end", () => cb(null, s)); });
  return { status: r.status, text: r.body as string };
};
const tallyBalances = (vs: Voucher[]) => {
  const t = new Map<string, number>();
  for (const v of vs) for (const e of v.entries) t.set(e.ledger, (t.get(e.ledger) ?? 0) + e.amount);
  return t;
};

/* ---- The audit --------------------------------------------------------------- */

const allBills = async () => {
  const items: any[] = [];
  for (let page = 1; ; page++) {
    const r = await get(`/api/bills?limit=100&page=${page}`);
    items.push(...r.items);
    if (items.length >= r.total) return items;
  }
};
const csvSum = (text: string, column: string) => {
  const rows = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/).map((l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "")));
  const at = rows[0].indexOf(column);
  expect(at, `CSV column ${column}`).toBeGreaterThanOrEqual(0);
  return rows.slice(1).reduce((t, r) => t + paise(r[at] || "0"), 0);
};

/** Adds up what is owed in every place that shows it. */
async function audit(when = "") {
  const bills = await allBills();
  const owed = bills.reduce((t, b) => t + b.balance_paise, 0);
  for (const b of bills) {
    expect(b.total_paise, `${when} ${b.bill_no} total`).toBe(b.subtotal_paise + b.gst_paise + b.reimbursement_paise);
    expect(b.balance_paise, `${when} ${b.bill_no} balance`).toBe(b.status === "cancelled" ? 0 : b.total_paise - b.paid_paise - b.credited_paise - b.discount_paise);
    expect(b.balance_paise, `${when} ${b.bill_no} overpaid`).toBeGreaterThanOrEqual(0);
  }
  const summary = await get("/api/bills/summary");
  expect(summary.outstanding_paise, `${when} tiles: to collect`).toBe(owed);
  expect(summary.overdue_paise, `${when} tiles: overdue`).toBe(bills.filter((b) => b.overdue).reduce((t, b) => t + b.balance_paise, 0));

  const report = await get(`/api/reports/fees?${ALL}`);
  expect(report.summary.outstanding_paise, `${when} fees report`).toBe(owed);
  expect(report.summary.collected_paise, `${when} receipts in the report`).toBe(bills.reduce((t, b) => t + b.paid_paise, 0));

  const live = bills.filter((b) => !b.client_deleted);
  const due = await get("/api/reminders");
  expect(due.totals.balance_paise, `${when} reminders`).toBe(live.reduce((t, b) => t + b.balance_paise, 0));
  expect(due.totals.overdue_paise, `${when} overdue alert`).toBe(live.filter((b) => b.overdue).reduce((t, b) => t + b.balance_paise, 0));

  expect(csvSum((await call("GET", "/api/exports/bills.csv")).text, "Balance due"), `${when} bills.csv`).toBe(owed);

  const clients = [...new Set(bills.map((b) => b.client_id))];
  for (const id of clients) {
    const mine = bills.filter((b) => b.client_id === id).reduce((t, b) => t + b.balance_paise, 0);
    expect((await get(`/api/reports/ledger?client_id=${id}&${ALL}`)).closing_paise, `${when} statement of client ${id}`).toBe(mine);
  }

  const v = await xml("vouchers");
  if (bills.some((b) => b.status === "active")) {
    const vouchers = readVouchers(v.text);
    for (const x of vouchers) {
      expect(x.entries.reduce((t, e) => t + e.amount, 0), `${when} Tally ${x.type} ${x.number} balances`).toBe(0);
      for (const e of x.entries) expect(e.yes, `${x.number}: debit sign`).toBe(e.amount > 0);
    }
    expect(new Set(vouchers.map((x) => x.id)).size, "Tally ids are unique").toBe(vouchers.length);
    const masters = (await xml("masters")).text;
    const debtors = [...masters.matchAll(/<LEDGER NAME="([^"]+)"[\s\S]*?<PARENT>([^<]+)<\/PARENT>/g)].filter((m) => m[2] === "Sundry Debtors").map((m) => unx(m[1]));
    const names = new Set([...masters.matchAll(/<LEDGER NAME="([^"]+)"/g)].map((m) => unx(m[1])).concat("Cash"));
    const t = tallyBalances(vouchers);
    for (const l of t.keys()) expect(names.has(l), `${when} Tally ledger "${l}" is in the masters file`).toBe(true);
    expect(debtors.reduce((s, d) => s + (t.get(d) ?? 0), 0), `${when} Tally debtors`).toBe(owed);
  }

  // Numbers: every series runs 1, 2, 3... with nothing missing or used twice.
  for (const [table, col] of [["bills", "bill_no"], ["payments", "receipt_no"], ["credit_notes", "cn_no"]]) {
    const series = new Map<string, number[]>();
    for (const r of (await db.query<any>(`SELECT ${col} AS n FROM ${table}`)).rows) {
      const cut = r.n.lastIndexOf("/");
      series.set(r.n.slice(0, cut), [...(series.get(r.n.slice(0, cut)) ?? []), Number(r.n.slice(cut + 1))]);
    }
    for (const [s, ns] of series) expect(ns.sort((a, b) => a - b), `${when} ${s} has no gaps`).toEqual(ns.map((_n, i) => i + 1));
  }
}

let seq = 0;
const newClient = (extra: object = {}) => ok("POST", "/api/clients", { name: `Client ${++seq}`, phone: "9825012345", email: `c${seq}@example.com`, ...extra });
const fee = (rupees: number, extra: object = {}) => ({ description: "GST return filing", quantity: 1, unit_price_paise: rupees * RS, ...extra });
const onBehalf = (rupees: number, extra: object = {}) => ({ description: "Self-assessment tax", kind: "reimbursement", quantity: 1, unit_price_paise: rupees * RS, ...extra });
const newBill = (client_id: number, items: object[], extra: object = {}) => ok("POST", "/api/bills", { client_id, bill_date: addDays(today, -20), due_date: addDays(today, -1), items, ...extra });

/* ====================================================================== */

describe("flow 0: every function answers sensibly to anyone, with anything", () => {
  const routes = allRoutes();
  const PUBLIC = ["POST /api/computers/ask", "GET /api/health", "GET /api/app", "GET /api/app/mark", "POST /api/auth/login", "POST /api/auth/forgot", "POST /api/auth/reset"];
  const url = (p: string, id: string) => p.replace(/:month/g, "2026-05").replace(/:[a-zA-Z]+/g, id);

  it("lists every function in docs/api.md, and no function that is gone", () => {
    expect(routes.length).toBeGreaterThan(100);
    const doc = read("docs/api.md");
    const documented = new Set([...doc.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/api[^`?\s]*)/g)].map((m) => `${m[1]} ${m[2]}`));
    const real = new Set(routes.map((r) => `${r.method} ${r.path}`));
    expect({ missing: [...real].filter((r) => !documented.has(r)), gone: [...documented].filter((r) => !real.has(r)) }).toEqual({ missing: [], gone: [] });
  });

  it("asks for a login everywhere except on the login page", async () => {
    for (const r of routes) {
      const res = await call(r.method, url(r.path, "1"), r.method === "GET" ? undefined : {}, "");
      if (PUBLIC.includes(`${r.method} ${r.path}`)) expect(res.status, `${r.method} ${r.path}`).not.toBe(401);
      else expect(res.status, `${r.method} ${r.path}`).toBe(401);
    }
  });

  it("keeps staff out of everything that is for administrators (standard edition)", async () => {
    const standard = request(createApp(db, undefined, undefined, mailer, { ...options, singleAdmin: false }));
    const staff = (await standard.post("/api/auth/login").send({ username: "asha", password: "first-password" })).body.token;
    const closed = routes.filter((r) =>
      /^\/api\/(settings\/mail|client-files|backup|setup|tally|payroll|users|tds|ages)/.test(r.path) || /^\/api\/reports\/fees/.test(r.path) ||
      (r.method !== "GET" && /^\/api\/(settings|reminders\/settings)/.test(r.path)) || /(void|cancel|credit-notes)$/.test(r.path));
    expect(closed.length).toBeGreaterThan(50);
    for (const r of closed) {
      const res = await (standard as any)[r.method.toLowerCase()](url(r.path, "1")).set({ Authorization: `Bearer ${staff}` }).send(r.method === "GET" ? undefined : {});
      expect(res.status, `${r.method} ${r.path}`).toBe(403);
    }
  });

  it("never breaks on a wrong address, an empty form or nonsense values", async () => {
    const junk = [
      {}, [], { items: "x" },
      { name: "x".repeat(5000), amount_paise: -1, client_id: 999999999999, items: [{}] },
      { amount_paise: 1e18, client_id: 1.5, bill_date: "2026-02-31", items: [{ description: "x", quantity: 1e9, unit_price_paise: 1e18 }], reason: "\u0000\u0000\u0000", paid_on: "31/12/2026", method: "gold" },
    ];
    const broken: string[] = [];
    for (const r of routes.filter((x) => x.path !== "/api/auth/account")) {
      for (const id of ["0", "abc", "-1", "1.5", "99999999999999999999", "%E0%A4%A"]) {
        if (!r.path.includes(":") && id !== "0") continue;
        for (const body of r.method === "GET" || r.method === "DELETE" ? [undefined] : junk) {
          const res = await call(r.method, url(r.path, id) + (r.method === "GET" ? "?page=-1&limit=abc&fy=abc&month=2026-13&from=x&to=y&client_id=abc&group_id=x&q=%25" : ""), body as object);
          if (res.status >= 500) broken.push(`${r.method} ${url(r.path, id)} ${JSON.stringify(body)?.slice(0, 60)} -> ${res.status}`);
        }
      }
    }
    expect([...new Set(broken)]).toEqual([]);
  }, 120_000);
});

/* ====================================================================== */

describe("flow 1: a bill, in every state, with every action", () => {
  // Fees 1,000 + GST 180 + 500 paid on the client's behalf = 1,680.
  const items = [fee(1000), onBehalf(500)];
  const states: Record<string, (c: any) => Promise<any>> = {
    unpaid: async (c) => newBill(c.id, items),
    "part paid": async (c) => { const b = await newBill(c.id, items); return ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 700 * RS, method: "upi" }); },
    paid: async (c) => { const b = await newBill(c.id, items); return ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 1680 * RS, method: "cash" }); },
    credited: async (c) => { const b = await newBill(c.id, [fee(1000)]); await ok("POST", `/api/bills/${b.id}/credit-notes`, { reason: "Not done", items: [fee(1000)] }); return b; },
    "written off": async (c) => { const b = await newBill(c.id, items); return ok("POST", `/api/bills/${b.id}/discounts`, { amount_paise: 1680 * RS, reason: "Goodwill" }); },
    cancelled: async (c) => { const b = await newBill(c.id, items); return ok("POST", `/api/bills/${b.id}/cancel`, { reason: "Made by mistake" }); },
    "client deleted": async (c) => { const b = await newBill(c.id, items); await ok("DELETE", `/api/clients/${c.id}`); return b; },
  };
  const edit = (b: any, change: object) => ["PUT", `/api/bills/${b.id}`, { client_id: b.client_id, bill_date: b.bill_date, due_date: b.due_date, notes: b.notes, items: b.items, ...change }] as const;
  const actions: Record<string, (b: any) => readonly [string, string, object?]> = {
    "change items": (b) => edit(b, { items: [fee(1200)] }),
    "change notes": (b) => edit(b, { notes: "Thank you" }),
    "part payment": (b) => ["POST", `/api/bills/${b.id}/payments`, { amount_paise: 100 * RS, method: "cheque", reference: "000123" }],
    "too much": (b) => ["POST", `/api/bills/${b.id}/payments`, { amount_paise: 1681 * RS, method: "upi" }],
    "credit note": (b) => ["POST", `/api/bills/${b.id}/credit-notes`, { reason: "Reduced", items: [fee(100)] }],
    discount: (b) => ["POST", `/api/bills/${b.id}/discounts`, { amount_paise: 50 * RS, reason: "Agreed" }],
    settle: (b) => ["POST", `/api/bills/${b.id}/settle`, {}],
    cancel: (b) => ["POST", `/api/bills/${b.id}/cancel`, { reason: "Made by mistake" }],
    remind: (b) => ["POST", "/api/reminders/draft", { client_id: b.client_id, bill_ids: [b.id] }],
    "print PDF": (b) => ["GET", `/api/bills/${b.id}/pdf`],
  };
  //                    items notes  pay  over   cn  disc settle cancel remind pdf
  const expected: Record<string, number[]> = {
    unpaid:           [200, 200, 201, 400, 201, 201, 200, 200, 200, 200],
    "part paid":      [409, 200, 201, 400, 201, 201, 200, 409, 200, 200],
    paid:             [409, 200, 400, 400, 400, 400, 400, 409, 409, 200],
    credited:         [409, 200, 400, 400, 400, 400, 400, 409, 409, 200],
    "written off":    [409, 200, 400, 400, 400, 400, 400, 409, 409, 200],
    cancelled:        [409, 409, 409, 409, 409, 409, 409, 409, 409, 200],
    "client deleted": [200, 200, 201, 400, 201, 201, 200, 200, 409, 200],
  };
  for (const [state, make] of Object.entries(states)) {
    it(`${state}: allows what it should, refuses the rest, and the books agree`, async () => {
      const got: number[] = [];
      for (const [name, act] of Object.entries(actions)) {
        const b = await make(await newClient());
        const full = await get(`/api/bills/${b.id}`);
        const [method, url, body] = act(full);
        const r = await call(method, url, body);
        got.push(r.status);
        if (r.status >= 400) expect(await get(`/api/bills/${b.id}`), `${state} / ${name} was refused but changed something`).toEqual(full);
      }
      expect(got).toEqual(expected[state]);
      await audit(state);
    }, 60_000);
  }

  it("voiding a payment or discount brings the amount back, once", async () => {
    const b = await newBill((await newClient()).id, items);
    const paid = await ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 1000 * RS, method: "upi", settle_rest: true, settle_as: "discount" });
    expect(paid.state).toBe("paid");
    expect((await ok("POST", `/api/payments/${paid.payments[0].id}/void`, { reason: "Bounced" })).balance_paise).toBe(1000 * RS);
    expect((await call("POST", `/api/payments/${paid.payments[0].id}/void`, { reason: "Again" })).status).toBe(409);
    expect((await call("POST", `/api/payments/${paid.payments[0].id}/receipt/email`, {})).status).toBe(409);
    expect((await ok("POST", `/api/discounts/${paid.discounts[0].id}/void`, { reason: "Mistake" })).balance_paise).toBe(1680 * RS);
    expect((await ok("POST", `/api/bills/${b.id}/cancel`, { reason: "Start again" })).state).toBe("cancelled");
    await audit("after voids");
  });

  it("two clicks at the same moment take the money only once", async () => {
    const b = await newBill((await newClient()).id, items);
    const r = await Promise.all(Array.from({ length: 6 }, () => call("POST", `/api/bills/${b.id}/payments`, { amount_paise: 1680 * RS, method: "upi" })));
    expect(r.map((x: any) => x.status).sort()).toEqual([201, 400, 400, 400, 400, 400]);
    await audit("after double clicks");
  });

  it("stays right through 400 random steps", async () => {
    let s = 20261230;
    const rnd = (n: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n;
    const clients = [await newClient(), await newClient({ gstin: "27AAAAA0000A1Z2" }), await newClient({ name: "Client 1", same_ok: true }), await newClient({ name: "Cash" })];
    const ids: number[] = [];
    const count: Record<string, number> = {};
    for (let i = 0; i < 400; i++) {
      const id = ids[rnd(ids.length || 1)];
      const amount = 1 + rnd(150_000);
      const bill = id ? (await call("GET", `/api/bills/${id}`)).body : null;
      const pick = ids.length < 5 ? 0 : rnd(11);
      const step: readonly [string, string, object?] =
        pick <= 1 ? ["POST", "/api/bills", { client_id: clients[rnd(4)].id, bill_date: addDays(today, -rnd(900)), fy_start: rnd(3) ? undefined : fyStartOf(today) - rnd(3), items: [fee(1 + rnd(3000), { quantity: 1 + rnd(3) }), ...(rnd(2) ? [onBehalf(1 + rnd(500), { fy_start: 2024 })] : [])] }]
        : pick === 2 ? edit(bill, { items: [fee(1 + rnd(2000))], bill_date: addDays(today, -rnd(60)), due_date: today })
        : pick === 3 ? ["POST", `/api/bills/${id}/payments`, { amount_paise: amount, method: ["cash", "upi", "cheque", "other"][rnd(4)], paid_on: addDays(today, -rnd(20)) }]
        : pick === 4 ? ["POST", `/api/bills/${id}/payments`, { amount_paise: amount, method: "upi", settle_rest: true }]
        : pick === 5 ? ["POST", `/api/bills/${id}/credit-notes`, { reason: "Reduced", items: [fee(1 + rnd(500))] }]
        : pick === 6 ? ["POST", `/api/bills/${id}/discounts`, { amount_paise: amount, reason: "Agreed" }]
        : pick === 7 ? ["POST", `/api/bills/${id}/settle`, { settle_as: rnd(2) ? "discount" : undefined }]
        : pick === 8 ? ["POST", `/api/bills/${id}/cancel`, { reason: "Mistake" }]
        : pick === 9 ? ["POST", `/api/payments/${bill.payments[0]?.id ?? 0}/void`, { reason: "Bounced" }]
        : ["PUT", "/api/settings", { org_name: "Arata Associates LLP", org_state: "Gujarat (24)", bank_name: "HDFC Bank", gst_enabled: rnd(2) === 0, gst_rate_percent: [5, 12, 18][rnd(3)] }];
      const r = await call(...step);
      expect(r.status, `step ${i}: ${JSON.stringify(step)} ${JSON.stringify(r.body)}`).toBeLessThan(500);
      count[r.status] = (count[r.status] ?? 0) + 1;
      if (step[1] === "/api/bills" && r.status === 201) ids.push(r.body.id);
      if (i % 50 === 49) await audit(`random step ${i}`);
    }
    expect(count[201]).toBeGreaterThan(80); // the walk did real work
    await ok("PUT", "/api/settings", { org_name: "Arata Associates LLP", org_state: "Gujarat (24)", bank_name: "HDFC Bank", gst_enabled: true, org_gstin: "24AAAFE1234F1Z6", gst_rate_percent: 18 });
  }, 180_000);
});

/* ====================================================================== */

describe("flow 2: the pending dues alert", () => {
  it("a bill due on 29/12 is not an alert on 29/12, is one on 30/12, and goes when it is paid", async () => {
    const c = await newClient();
    const b = await newBill(c.id, [fee(1000)], { bill_date: "2026-12-14", due_date: "2026-12-29" });
    const on = async (d: string) => (await dueClients(db, d, c.id))[0];
    expect(await on("2026-12-29")).toMatchObject({ overdue_paise: 0, balance_paise: 1180 * RS });
    expect((await on("2026-12-30")).bills[0]).toMatchObject({ overdue: true, days_overdue: 1 });
    expect((await on("2027-01-05")).bills[0]).toMatchObject({ overdue: true, days_overdue: 7 });
    await ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 1000 * RS, method: "upi" });
    expect((await on("2026-12-30")).overdue_paise).toBe(180 * RS);
    await ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 180 * RS, method: "upi" });
    expect(await on("2026-12-30")).toBeUndefined();
  });

  it("is given to the main page for a bill whose due date was yesterday", async () => {
    const c = await newClient();
    await newBill(c.id, [fee(100)]); // due yesterday
    const other = await newClient();
    await newBill(other.id, [fee(100)], { due_date: today });
    const items = (await get("/api/reminders")).items;
    expect(items.find((x: any) => x.client_id === c.id)).toMatchObject({ overdue_paise: 118 * RS, bills: [{ days_overdue: 1, overdue: true }] });
    expect(items.find((x: any) => x.client_id === other.id)).toMatchObject({ overdue_paise: 0 });
  });
});

/* ====================================================================== */

describe("flow 3: the financial year on every billing line", () => {
  it("is kept and shown on fees, amounts paid on behalf and credit notes, and can be left out where it is optional", async () => {
    const c = await newClient();
    const b = await newBill(c.id, [fee(1000, { fy_start: 2024 }), fee(10), onBehalf(500, { fy_start: 2023 }), onBehalf(5)], { fy_start: 2025 });
    expect(b.items.map((i: any) => i.fy_start)).toEqual([2024, 2025, 2023, null]);
    await call("PUT", `/api/bills/${b.id}`, { client_id: c.id, bill_date: b.bill_date, items: [...b.items.slice(0, 3), onBehalf(5, { fy_start: 2022 })] });
    expect((await get(`/api/bills/${b.id}`)).items.map((i: any) => i.fy_start)).toEqual([2024, 2025, 2023, 2022]);
    const cn = await ok("POST", `/api/bills/${b.id}/credit-notes`, { reason: "Reduced", items: [fee(100, { fy_start: 2024 }), fee(1)] });
    expect(cn.items.map((i: any) => i.fy_start)).toEqual([2024, null]);
    expect((await call("POST", "/api/bills", { client_id: c.id, items: [fee(1, { fy_start: 1900 })] })).status).toBe(400);
    const files = fs.readdirSync(folder).filter((f) => f === `Client ${seq}`).flatMap((f) => ["bills", "credit-notes"].map((d) => path.join(folder, f, d)));
    const [bill, note] = files.map((d) => fs.readFileSync(path.join(d, fs.readdirSync(d)[0]), "utf8"));
    for (const y of ["FY 2024-2025", "FY 2025-2026", "FY 2023-2024", "FY 2022-2023"]) expect(bill).toContain(y);
    expect(note).toContain("FY 2024-2025");
    for (const u of [`/api/bills/${b.id}/pdf`, `/api/credit-notes/${cn.id}/pdf`]) expect((await call("GET", u)).status).toBe(200);
    expect(readVouchers((await xml("vouchers")).text).find((v) => v.number === b.bill_no)!.narration).toContain("Self-assessment tax (FY 2023-24)");
  });
});

/* ====================================================================== */

describe("flow 4: a change in one place shows in every other", () => {
  it("client's name, mobile and GSTIN", async () => {
    const c = await newClient({ name: "Old Name Traders" });
    const b = await newBill(c.id, [fee(1000)]);
    const p = await ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 100 * RS, method: "upi" });
    await ok("PUT", `/api/clients/${c.id}`, { name: "New Name & Sons", phone: "9825054321", email: "new@example.com", gstin: "27AAAAA0000A1Z2", same_ok: true });
    expect((await get(`/api/bills/${b.id}`)).client_name).toBe("New Name & Sons");
    expect((await get("/api/bills?q=New+Name")).total).toBe(1);
    expect((await get("/api/bills?q=Old+Name")).total).toBe(0);
    expect((await get("/api/reminders")).items.find((x: any) => x.client_id === c.id)).toMatchObject({ client_name: "New Name & Sons", client_phone: "9825054321", client_email: "new@example.com" });
    expect((await get(`/api/payments/${p.payments[0].id}/receipt`)).client_name).toBe("New Name & Sons");
    expect((await get(`/api/reports/ledger?client_id=${c.id}`)).name).toBe("New Name & Sons");
    expect((await call("GET", "/api/exports/bills.csv")).text).not.toContain("Old Name Traders");
    const [m, v] = [(await xml("masters")).text, (await xml("vouchers")).text];
    for (const t of [m, v]) { expect(t).toContain("New Name &amp; Sons"); expect(t).not.toContain("Old Name Traders"); }
    // The bill keeps the client as on its day. Once the present details are put on it, another state means IGST, not CGST and SGST.
    expect(readVouchers(v).find((x) => x.number === b.bill_no)!.entries.map((e) => e.ledger)).toContain("Output CGST");
    await ok("POST", `/api/bills/${b.id}/client-details`);
    expect(readVouchers((await xml("vouchers")).text).find((x) => x.number === b.bill_no)!.entries.map((e) => e.ledger)).toContain("Output IGST");
    expect(fs.existsSync(path.join(folder, "Old Name Traders"))).toBe(false);
    expect(fs.readFileSync(path.join(folder, "New Name & Sons", "client-details.txt"), "utf8")).toContain("9825054321");
  });

  it("the firm's details and the GST rate (new bills only)", async () => {
    const c = await newClient();
    const before = await newBill(c.id, [fee(1000)]);
    await ok("PUT", "/api/settings", { org_name: "Arata Associates LLP", org_state: "Gujarat (24)", org_mobile: "9825099999", bank_name: "Test Bank", upi_id: "new@bank", gst_enabled: true, org_gstin: "24AAAFE1234F1Z6", gst_rate_percent: 5 });
    const after = await newBill(c.id, [fee(1000)]);
    expect([before.gst_paise, after.gst_paise, (await get(`/api/bills/${before.id}`)).gst_paise]).toEqual([180 * RS, 50 * RS, 180 * RS]);
    expect((await ok("POST", "/api/reminders/draft", { client_id: c.id, bill_ids: [after.id] })).message).toContain("new@bank");
    expect((await get("/api/tally/ledgers")).items.find((l: any) => l.key === "bank").name).toBe("Test Bank");
    await ok("PUT", "/api/settings", { org_name: "Arata Associates LLP", org_state: "Gujarat (24)", bank_name: "HDFC Bank", gst_enabled: true, org_gstin: "24AAAFE1234F1Z6", gst_rate_percent: 18 });
  });
});

/* ====================================================================== */

describe("flow 5: export to Tally", () => {
  it("writes both files in Tally's form, the same ids every time, and says what was left out", async () => {
    const [a, b] = [(await xml("vouchers")).text, (await xml("vouchers")).text];
    expect(a).toBe(b);
    expect(a).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\r\n<ENVELOPE>\r\n<HEADER><TALLYREQUEST>Import Data<\/TALLYREQUEST><\/HEADER>/);
    expect(a).toContain("<REPORTNAME>Vouchers</REPORTNAME>");
    expect((await xml("masters")).text).toContain("<REPORTNAME>All Masters</REPORTNAME>");
    expect(a).not.toMatch(/[^\x09\x0a\x0d\x20-\x7e]/); // plain characters only
    const p = await get(`/api/tally/preview?${ALL}`);
    expect(p.vouchers).toBe(readVouchers(a).length);
    expect(p.last).toMatchObject({ from: "1990-04-01" });
    expect(p.warnings.join(" ")).toMatch(/Cancelled, so left out: bill/);
    const cancelled = (await allBills()).filter((x) => x.status === "cancelled").map((x) => x.bill_no);
    expect(readVouchers(a).filter((v) => v.type === "Sales" && cancelled.includes(v.number))).toEqual([]);
  });

  it("keeps to the dates asked for, uses the user's ledger names, and refuses an empty or backward range", async () => {
    const c = await newClient({ name: "Tally & Co <Ahmedabad> \u0AB6" });
    const b = await newBill(c.id, [fee(1000)], { bill_date: "2020-05-10", due_date: "2020-06-10", fy_start: 2020 });
    await ok("POST", `/api/bills/${b.id}/payments`, { amount_paise: 1180 * RS, method: "cheque", paid_on: "2020-07-01" });
    const names = Object.fromEntries((await get("/api/tally/ledgers")).items.map((l: any) => [l.key, l.name]));
    await ok("PUT", "/api/tally/ledgers", { ...names, fees: "Consultancy Income", bank: "HDFC Current A/c" });
    expect(readVouchers((await xml("vouchers", "from=2020-05-01&to=2020-05-31")).text).map((v) => [v.type, v.date, v.number])).toEqual([["Sales", "20200510", b.bill_no]]);
    const vs = readVouchers((await xml("vouchers", "from=2020-05-01&to=2020-07-31")).text);
    expect(vs.map((v) => v.type)).toEqual(["Sales", "Receipt"]);
    expect([...tallyBalances(vs)]).toEqual([["Tally & Co <Ahmedabad> \u0AB6", 0], ["Consultancy Income", -1000 * RS], ["Output CGST", -90 * RS], ["Output SGST", -90 * RS], ["HDFC Current A/c", 1180 * RS]]);
    expect((await xml("vouchers", "from=2019-05-01&to=2019-05-31")).status).toBe(409);
    expect((await xml("vouchers", "from=2020-05-31&to=2020-05-01")).status).toBe(400);
    expect((await call("PUT", "/api/tally/ledgers", { ...names, fees: "" })).status).toBe(400);
    await ok("PUT", "/api/tally/ledgers", names);
  });

  it("gives clients with the same name, or a ledger's name, their own Tally ledgers", async () => {
    const [x, y] = [await newClient({ name: "Same Name" }), await newClient({ name: "same  name", file_no: "F-7" })];
    for (const c of [x, y]) await newBill(c.id, [fee(10)], { bill_date: "2019-05-10", due_date: null, fy_start: 2019 });
    expect(readVouchers((await xml("vouchers", "from=2019-05-10&to=2019-05-10")).text).map((v) => v.entries[0].ledger)).toEqual(["Same Name", "same name (F-7)"]);
  });
});

/* ====================================================================== */

describe("flow 6: a month's payroll, in every state, with every action", () => {
  let e: any;
  let line: any;
  const month = "2026-06";
  const inputs = { bonus_paise: 0, deduction_paise: 0, tds_paise: 0, recovery_paise: null, note: "" };
  const actions = (): Record<string, readonly [string, string, object?]> => ({
    absence: ["PUT", "/api/payroll/attendance", { employee_id: e.id, day: "2026-06-10", status: "A" }],
    edit: ["PUT", `/api/payroll/months/${month}/lines/${e.id}`, inputs],
    advance: ["POST", "/api/payroll/advances", { employee_id: e.id, given_on: "2026-06-05", amount_paise: 3000 * RS, recovery_paise: 1000 * RS, method: "cash" }],
    "new salary": ["POST", `/api/payroll/employees/${e.id}/salary`, { month, basic_paise: 20000 * RS, hra_paise: 5000 * RS, other_paise: 0 }],
    "leaving before": ["PUT", `/api/payroll/employees/${e.id}`, { name: e.name, joined_on: "2026-06-01", left_on: "2026-05-31", tax_regime: "new" }],
    pay: ["POST", `/api/payroll/lines/${line?.id ?? 0}/pay`, { paid_on: "2026-07-01", method: "bank_transfer" }],
    payslip: ["GET", `/api/payroll/lines/${line?.id ?? 0}/payslip.pdf`],
    unpay: ["POST", `/api/payroll/lines/${line?.id ?? 0}/unpay`, {}],
    reopen: ["POST", `/api/payroll/months/${month}/reopen`, {}],
    finalise: ["POST", `/api/payroll/months/${month}/finalise`, {}],
  });
  const run = async (names: string[]) => {
    const got: Record<string, number> = {};
    for (const n of names) got[n] = (await call(...(actions()[n] as [string, string, object?]))).status;
    return got;
  };
  const refresh = async () => { line = (await get(`/api/payroll/months/${month}`)).lines.find((l: any) => l.employee_id === e.id); };

  it("draft, finalised, paid, undone, reopened", async () => {
    e = await ok("POST", "/api/payroll/employees", { name: "Meera Joshi", joined_on: "2026-06-01", tax_regime: "new", email: "meera@example.com", pan: "ABCDE1234F", salary: { basic_paise: 20000 * RS, hra_paise: 5000 * RS, other_paise: 0 } });
    expect(await run(["absence", "edit", "advance", "new salary", "leaving before", "pay", "payslip", "unpay", "reopen"])).toEqual(
      { absence: 200, edit: 200, advance: 201, "new salary": 200, "leaving before": 400, pay: 404, payslip: 404, unpay: 404, reopen: 409 });
    expect(await run(["finalise"])).toEqual({ finalise: 200 });
    await refresh();
    expect(line).toMatchObject({ gross_paise: 25000 * RS, pt_paise: 200 * RS, recovery_paise: 1000 * RS, net_paise: 23800 * RS });
    expect(await run(["absence", "edit", "advance", "new salary", "unpay", "finalise", "payslip", "pay"])).toEqual(
      { absence: 409, edit: 409, advance: 409, "new salary": 409, unpay: 409, finalise: 409, payslip: 200, pay: 200 });
    expect(await run(["pay", "reopen", "absence", "unpay", "reopen", "absence", "finalise"])).toEqual({ pay: 409, reopen: 200, absence: 200, unpay: 200, finalise: 200 });
  });

  it("reaches Tally with salary payable, tax and the advance all in agreement", async () => {
    await refresh();
    const range = "from=2026-06-01&to=2026-07-31";
    const mine = async () => tallyBalances(readVouchers((await xml("vouchers", range)).text).filter((v) => /^(SAL|SALPAY|ADV)\//.test(v.number)));
    let t = await mine();
    expect(Object.fromEntries(t)).toEqual({ Salary: 25000 * RS, "Professional Tax Payable": -200 * RS, "Salary Advance": 2000 * RS, "Salary Payable": -23800 * RS, Cash: -3000 * RS });
    await ok("POST", `/api/payroll/lines/${line.id}/pay`, { paid_on: "2026-07-01", method: "bank_transfer", reference: "UTR1" });
    t = await mine();
    expect(t.get("Salary Payable")).toBe(0);
    expect(t.get("HDFC Bank")).toBe(-23800 * RS);
    expect((await get("/api/payroll/employees")).items[0].advances[0].due_paise).toBe(2000 * RS);
  });

  it("partners: credited, paid, removed, and the same in Tally", async () => {
    await ok("POST", "/api/payroll/partners", { name: "Partner One", pan: "ABCDE1234F", is_working: true });
    const id = (await get("/api/payroll/partners?fy=2026")).partners.at(-1).id;
    const r = await ok("POST", "/api/payroll/partner-entries", { partner_id: id, entry_date: "2026-07-31", kind: "remuneration", amount_paise: 50000 * RS });
    const x = r.entries.at(-1);
    expect((await call("POST", `/api/payroll/partner-entries/${x.id}/pay`, { paid_on: "2026-07-01", method: "upi" })).status).toBe(400);
    await ok("POST", `/api/payroll/partner-entries/${x.id}/pay`, { paid_on: "2026-08-01", method: "upi" });
    const range = "from=2026-07-01&to=2026-08-31";
    const t = tallyBalances(readVouchers((await xml("vouchers", range)).text).filter((v) => v.number.startsWith("PTR")));
    expect(Object.fromEntries(t)).toEqual({ "Remuneration to Partners": 50000 * RS, "TDS on Partners Payable": -5000 * RS, "Partner One - Current A/c": 0, "HDFC Bank": -45000 * RS });
  });
});

/* ====================================================================== */

describe("flow 8: getting back in when the administrator's password is lost", () => {
  const login = (password: string) => api.post("/api/auth/login").send({ username: "admin", password });
  const waitForMail = async () => { for (let i = 0; i < 100 && !sent.length; i++) await new Promise((r) => setTimeout(r, 20)); return sent[0]; };

  it("by the emailed link: once only, ending every other login; and it never says whether an account exists", async () => {
    await ok("PUT", "/api/settings/mail", { smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: null, smtp_from: "office@example.com", app_url: "http://OFFICE-PC:4100" });
    await db.query("UPDATE users SET email = 'owner@example.com' WHERE username = 'admin'");
    sent.length = 0;
    const replies = [await api.post("/api/auth/forgot").send({ login: "nobody" }), await api.post("/api/auth/forgot").send({ login: "admin" })];
    expect(replies.map((r) => [r.status, r.body])).toEqual([[200, { ok: true }], [200, { ok: true }]]);
    const mail = await waitForMail();
    expect(sent.length).toBe(1);
    expect(mail.to).toBe("owner@example.com");
    const token = /http:\/\/OFFICE-PC:4100\/reset-password\?token=(\S+)/.exec(mail.text)![1];
    expect((await api.post("/api/auth/reset").send({ token: "wrong", password: "second-password" })).status).toBe(400);
    const old = admin;
    expect((await api.post("/api/auth/reset").send({ token, password: "second-password" })).body).toMatchObject({ username: "admin" });
    expect((await api.post("/api/auth/reset").send({ token, password: "third-password" })).status).toBe(400);
    expect((await call("GET", "/api/bills", undefined, old)).status).toBe(401);
    expect((await login("first-password")).status).toBe(401);
    admin = (await login("second-password")).body.token;
    await get("/api/bills");
  });

  it("on the computer itself, without any email: only an administrator's password, and nothing else changes", async () => {
    const before = (await db.query("SELECT COUNT(*) AS n, SUM(total_paise) AS t FROM bills")).rows;
    const [me] = await administrators(db);
    await expect(recoverAdmin(db, me.id, "short")).rejects.toThrow(/8 to 100/);
    const staff = (await db.query<{ id: number }>("SELECT id FROM users WHERE role = 'staff'")).rows[0].id;
    await expect(recoverAdmin(db, staff, "long-enough-password")).rejects.toThrow(/not found/);
    await recoverAdmin(db, me.id, "recovered-password");
    expect((await login("second-password")).status).toBe(401);
    admin = (await login("recovered-password")).body.token;
    expect(admin).toBeTruthy();
    expect((await db.query("SELECT COUNT(*) AS n, SUM(total_paise) AS t FROM bills")).rows).toEqual(before);
  });
});

describe("flow 9: the edition's own logo", () => {
  it("shows from the first start, gives way to an uploaded one, and comes back when that is removed", async () => {
    const svg = fs.readFileSync(path.join(repo, "installer/arata/brand/mark.svg"));
    expect((await get("/api/app")).mark_version).toBe(0);
    config.brandDir = path.join(repo, "installer/arata/brand");
    try {
      expect((await get("/api/app")).mark_version).toBeGreaterThan(0);
      const shown = await call("GET", "/api/app/mark", undefined, ""); // before logging in
      expect([shown.headers["content-type"], Buffer.from(shown.body).equals(svg)]).toEqual([expect.stringMatching(/^image\/svg\+xml/), true]);
      expect((await get("/api/setup")).items.find((i: any) => i.key === "logo")).toBeUndefined(); // nothing to upload
      expect(await get("/api/settings")).toMatchObject({ has_logo: true, logo_built_in: true });
      const other = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      expect((await call("PUT", "/api/settings/logo").set("Content-Type", "image/png").send(other)).body).toMatchObject({ has_logo: true, logo_built_in: false });
      expect((await call("GET", "/api/settings/logo")).body.equals(other)).toBe(true);
      expect((await call("DELETE", "/api/settings/logo")).body).toMatchObject({ has_logo: true, logo_built_in: true });
      const b = await newBill((await newClient()).id, [fee(10)]);
      // Shapes, not pixels: the PDF holds no picture at all, so it stays sharp however far it is enlarged.
      const pdf = await call("GET", `/api/bills/${b.id}/pdf`);
      expect([pdf.status, pdf.body.includes("/Subtype /Image")]).toEqual([200, false]);
      expect((await call("PUT", "/api/settings/logo").set("Content-Type", "image/png").send(svg)).status).toBe(400); // uploads: still no SVG
      config.brandDir = path.join(repo, "no-such-folder");
      expect(await get("/api/settings")).toMatchObject({ has_logo: false });
    } finally {
      config.brandDir = null;
    }
  });

  it("uses only plain shapes: anything else in such a file makes it no logo", () => {
    const path1 = '<path fill="#142848" fill-rule="evenodd" d="M0 0L1 1Z"/>';
    expect(readShapes(`<svg viewBox="0 0 10 10">${path1}</svg>`)?.paths).toHaveLength(1);
    for (const bad of [`<svg viewBox="0 0 10 10">${path1}<script>1</script></svg>`, `<svg viewBox="0 0 0 10">${path1}</svg>`, `<svg>${path1}</svg>`, '<svg viewBox="0 0 10 10"></svg>', "not a picture"]) expect(readShapes(bad), bad).toBeNull();
  });

  it("fills in the firm it was made for, and leaves alone what was typed or emptied", async () => {
    const own = await connect("pglite:memory");
    const brand = fs.mkdtempSync(path.join(os.tmpdir(), "brand-"));
    const org = async () => Object.fromEntries((await own.query<any>("SELECT key, value FROM settings")).rows.map((r) => [r.key, r.value]));
    const file = (name: string, settings: object) => fs.writeFileSync(path.join(brand, name), JSON.stringify({ type: "billing-software-firm-details", settings }));
    try {
      await migrate(own);
      fs.copyFileSync(path.join(repo, "installer/arata/brand/firm.json"), path.join(brand, "firm.json"));
      expect(await applyFirmDetails(own, brand)).toContain("org_name");
      expect(await org()).toMatchObject({ org_name: "Arata Associates LLP" });
      expect(await applyFirmDetails(own, brand)).toEqual([]);
      await own.query("UPDATE settings SET value = '' WHERE key = 'org_tagline'");
      expect(await applyFirmDetails(own, brand)).toEqual([]); // emptied on purpose
      // Phone numbers, people's names and addresses are for the administrator to type: never taken from a file.
      file("firm.json", { org_name: "Somebody Else", org_address: "1 Example Road", org_mobile: "9825012345", org_email: "a@example.com", signatory_name: "A Person", smtp_host: "evil.example" });
      expect(await applyFirmDetails(own, brand)).toEqual([]);
      const now = await org();
      expect([now.org_name, now.org_address || "", now.org_mobile || "", now.org_email || "", now.signatory_name || ""]).toEqual(["Arata Associates LLP", "", "", "", ""]);
      expect(now.smtp_host || "").toBe("");
      fs.writeFileSync(path.join(brand, "firm.json"), "{ damaged");
      expect(await applyFirmDetails(own, brand)).toEqual([]);
      expect(await applyFirmDetails(own, null)).toEqual([]);
    } finally {
      await own.close();
    }
  });
});

/* ====================================================================== */

describe("flow 7: versions and updates", () => {
  it("shows one version number everywhere", async () => {
    const versions: Record<string, string> = { "GET /api/app": (await get("/api/app")).version, "readme.md status": /\*\*Status:\*\* v(\d+\.\d+)/.exec(read("readme.md"))![1] + ".0" };
    for (const part of ["server", "client"]) {
      versions[`${part}/package.json`] = JSON.parse(read(`${part}/package.json`)).version;
      const lock = JSON.parse(read(`${part}/package-lock.json`));
      versions[`${part}/package-lock.json`] = lock.version;
      versions[`${part}/package-lock.json (packages)`] = lock.packages[""].version;
    }
    const minor = VERSION.split(".").slice(0, 2).join(".");
    versions["readme.md status"] = versions["readme.md status"].startsWith(`${minor}.`) ? VERSION : versions["readme.md status"];
    expect(versions).toEqual(Object.fromEntries(Object.keys(versions).map((k) => [k, VERSION])));
    expect(read("readme.md")).toContain(`## New in v${minor}`);
  });

  const dir = path.join(repo, "server/migrations");
  const steps = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

  it("numbers its database updates without a gap or a repeat", () => {
    expect(steps.map((f) => Number(f.slice(0, 3)))).toEqual(steps.map((_f, i) => i + 1));
  });

  it("brings a database of every earlier version up to date with nothing lost", async () => {
    const [main, mainApi, mainAdmin, mainFolder] = [db, api, admin, folder];
    try {
      for (let level = 1; level < steps.length; level++) {
        const old = await connect("pglite:memory");
        await old.query("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
        for (const f of steps.slice(0, level)) { await old.exec(fs.readFileSync(path.join(dir, f), "utf8")); await old.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]); }
        const has = async (t: string, c: string) => (await old.query("SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2", [t, c])).rowCount > 0;
        await old.exec("INSERT INTO users (username, password_hash, full_name, role) VALUES ('owner', 'x', 'Owner', 'admin'); INSERT INTO clients (name) VALUES ('Old Client')");
        const fy = (await has("bills", "fy_start")) ? [", fy_start", ", 2025"] : ["", ""];
        const kind = await has("bill_items", "kind");
        await old.exec(`INSERT INTO bills (bill_no, client_id, bill_date, subtotal_paise, gst_rate_percent, gst_paise, total_paise, created_by${fy[0]}${kind ? ", reimbursement_paise" : ""})
                        VALUES ('2025-26/0001', 1, '2025-05-10', 100000, 18, 18000, ${kind ? 168000 : 118000}, 1${fy[1]}${kind ? ", 50000" : ""})`);
        const ify = (await has("bill_items", "fy_start")) ? [", fy_start", ", 2025"] : ["", ""];
        await old.exec(`INSERT INTO bill_items (bill_id, description, quantity, unit_price_paise, line_total_paise${ify[0]}) VALUES (1, 'Old work', 1, 100000, 100000${ify[1]})`);
        if (kind) await old.exec(`INSERT INTO bill_items (bill_id, description, quantity, unit_price_paise, line_total_paise, kind${ify[0]}) VALUES (1, 'Tax paid', 1, 50000, 50000, 'reimbursement'${ify[1]})`);
        const payments = await has("payments", "id");
        const receipt = await has("payments", "receipt_no");
        if (payments) await old.exec(`INSERT INTO payments (bill_id, amount_paise, paid_on, method, created_by${receipt ? ", receipt_no" : ""}) VALUES (1, 18000, '2025-06-01', 'upi', 1${receipt ? ", 'RCT/2025-26/0001'" : ""})`);

        await migrate(old);
        await migrate(old); // a second start changes nothing
        db = old;
        await open(old);
        await old.query("UPDATE users SET password_hash = $1 WHERE id = 1", [await bcrypt.hash("first-password", 4)]);
        admin = (await api.post("/api/auth/login").send({ username: "owner", password: "first-password" })).body.token;
        const b = await get("/api/bills/1");
        expect(b.balance_paise, `from ${steps[level - 1]}`).toBe((kind ? 168000 : 118000) - (payments ? 18000 : 0));
        // An old bill prints as it always did: no year appears on an amount paid on behalf (it was not shown before v0.5).
        expect(b.items.map((i: any) => i.fy_start), `from ${steps[level - 1]}`).toEqual(kind && level < 17 ? [2025, null] : kind ? [2025, 2025] : [2025]);
        await audit(`from ${steps[level - 1]}`);
        await old.close();
      }
    } finally {
      [db, api, admin, folder] = [main, mainApi, mainAdmin, mainFolder];
    }
  }, 180_000);

  it("copies the database before an update changes it, and changes nothing if that fails", async () => {
    const old = await connect("pglite:memory");
    const backups = fs.mkdtempSync(path.join(os.tmpdir(), "before-"));
    const applied = async () => (await old.query("SELECT 1 FROM schema_migrations")).rowCount;
    let copies = 0;
    const copy = async () => { copies++; await backupBeforeUpdate(old, backups); };
    await old.query("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    for (const f of steps.slice(0, -2)) { await old.exec(fs.readFileSync(path.join(dir, f), "utf8")); await old.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]); }
    await expect(migrate(old, async () => { throw new Error("disk full"); })).rejects.toThrow("disk full");
    expect(await applied()).toBe(steps.length - 2);
    await migrate(old, copy);
    await migrate(old, copy); // an ordinary restart makes no extra copy
    expect([await applied(), copies, fs.readdirSync(backups).filter((f) => /^before-update-.*\.tar\.gz$/.test(f)).length]).toEqual([steps.length, 1, 1]);
    await old.close();
    const fresh = await connect("pglite:memory");
    await migrate(fresh, copy); // a new installation has nothing to copy
    expect(copies).toBe(1);
    await fresh.close();
  });

  it("refuses to open a database that a newer version has already changed", async () => {
    const newer = await connect("pglite:memory");
    await migrate(newer);
    await newer.query("INSERT INTO schema_migrations (name) VALUES ('999_future.sql')");
    await expect(migrate(newer)).rejects.toThrow(/newer version/);
    await newer.close();
  });

  it("and at the very end, everything above still agrees", async () => { await audit("end"); }, 60_000);
});
