import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import { config, type AppOptions } from "./config.js";
import { recordActivity } from "./lib/activity.js";
import type { Db } from "./db/index.js";
import { createBackups, type Backups } from "./lib/backups.js";
import { createClientFiles, type ClientFiles } from "./lib/clientFiles.js";
import { billingComputersOnly, thisComputer } from "./lib/computers.js";
import { createSmtpMailer, type Mailer } from "./lib/mailer.js";
import { createPinCheck } from "./lib/pin.js";
import { HttpError, errorHandler } from "./lib/errors.js";
import { requireAdmin, requireAuth } from "./middleware/auth.js";
import { attendRoutes } from "./routes/attend.js";
import { authRoutes } from "./routes/auth.js";
import { backupRoutes } from "./routes/backup.js";
import { billRoutes } from "./routes/bills.js";
import { clientFilesRoutes } from "./routes/clientFiles.js";
import { clientGroupRoutes } from "./routes/clientGroups.js";
import { clientRoutes } from "./routes/clients.js";
import { askHandler, computerRoutes } from "./routes/computers.js";
import { bookRoutes } from "./routes/books.js";
import { creditNoteRoutes } from "./routes/creditNotes.js";
import { deskRoutes } from "./routes/desk.js";
import { documentRoutes } from "./routes/documents.js";
import { exportRoutes } from "./routes/exports.js";
import { moneyRoutes } from "./routes/money.js";
import { officeRoutes } from "./routes/office.js";
import { paymentRoutes } from "./routes/payments.js";
import { payrollRoutes } from "./routes/payroll.js";
import { receiptRoutes } from "./routes/receipts.js";
import { reminderRoutes } from "./routes/reminders.js";
import { reportRoutes } from "./routes/reports.js";
import { securityRoutes } from "./routes/security.js";
import { serviceRoutes } from "./routes/services.js";
import { mailSettingsRoutes } from "./routes/mailSettings.js";
import { loadImage, settingsRoutes } from "./routes/settings.js";
import { VERSION } from "./lib/version.js";
import { setupRoutes } from "./routes/setup.js";
import { tallyRoutes } from "./routes/tally.js";
import { visitRoutes } from "./routes/visits.js";
import { workRoutes } from "./routes/work.js";
import { userRoutes } from "./routes/users.js";

/**
 * `files` writes each client's folder on disk and `backups` makes the database and second-location backups.
 * Both default to "off", which is what most tests want.
 */
export function createApp(
  db: Db,
  files: ClientFiles = createClientFiles(db, null),
  backups: Backups = createBackups(db, { dir: null, clientFilesDir: null }),
  mailer: Mailer = createSmtpMailer(db),
  options: AppOptions = config.app,
) {
  const app = express();
  app.use(cors());
  app.use("/api/signature", express.json({ limit: "2mb" })); // a picture
  // A zero character can't be stored as text and is never typed; it only comes from damaged input.
  app.use(express.json({ limit: "100kb", reviver: (_k, v) => (typeof v === "string" ? v.replaceAll("\u0000", "") : v) }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  // What this copy is called and which parts it has: needed before logging in, so it holds nothing private.
  app.get("/api/app", async (req, res) => {
    const mark = await loadImage(db, "mark");
    res.json({ version: VERSION, name: options.name, single_admin: options.singleAdmin, payroll: options.payroll, mark_version: mark ? mark.updatedAt.getTime() : 0, ...(await thisComputer(db, req, options)) });
  });
  app.get("/api/app/mark", async (_req, res) => {
    const mark = await loadImage(db, "mark");
    if (!mark) throw new HttpError(404, "No mark has been uploaded");
    res.set("Content-Type", mark.contentType).set("Cache-Control", "no-cache").send(mark.data);
  });
  // Everything else, the login included, opens only on the main computer and on those the administrator allowed for billing.
  const billingOnly = billingComputersOnly(db, options);
  app.post("/api/computers/ask", askHandler(db, options));
  app.use("/api/auth", billingOnly, authRoutes(db, mailer, options.singleAdmin));

  // For staff: a connected computer and a PIN, no login. Wrong PINs are counted together for both.
  if (options.payroll) {
    const checkPin = createPinCheck(db);
    app.use("/api/attend", attendRoutes(db, checkPin));
    app.use("/api/desk", deskRoutes(db, checkPin));
  }

  // Everything below needs a login (checked once, here, for all of it).
  const api = express.Router();
  api.use(billingOnly);
  api.use(requireAuth(db, options.singleAdmin));
  api.use(recordActivity(db)); // who changed what
  api.use("/clients", clientRoutes(db, files));
  api.use("/client-groups", clientGroupRoutes(db));
  api.use("/reports", reportRoutes(db)); // ledger (everyone), fees report (admins)
  api.use("/services", serviceRoutes(db));
  api.use("/bills", billRoutes(db, files));
  api.use("/exports", exportRoutes(db));
  api.use(paymentRoutes(db, files)); // /bills/:id/payments and /payments/:id/void
  api.use(moneyRoutes(db, files)); // advances, repeat bills, TDS deducted by clients, dues by age
  api.use(workRoutes(db, mailer)); // work, documents to collect, DSC register
  api.use("/office/computers", requireAdmin, computerRoutes(db, options));
  api.use(officeRoutes(db, files)); // status check, notes to staff, checks, regular work
  api.use("/visits", visitRoutes(db)); // clients who come in without an appointment
  api.use(receiptRoutes(db, mailer)); // /payments/:id/receipt, .pdf and /email
  api.use(creditNoteRoutes(db, files)); // /bills/:id/credit-notes and /credit-notes/:id
  api.use(documentRoutes(db)); // /bills/:id/pdf and /credit-notes/:id/pdf
  api.use("/settings/mail", requireAdmin, mailSettingsRoutes(db, mailer));
  api.use("/settings", settingsRoutes(db, files));
  api.use("/client-files", requireAdmin, clientFilesRoutes(files));
  api.use("/backup", requireAdmin, backupRoutes(db, backups, files));
  api.use("/reminders", reminderRoutes(db, mailer));
  api.use("/setup", requireAdmin, setupRoutes(db, options, files, backups, mailer));
  for (const p of ["/data-key", "/signature", "/activity", "/activity.csv", "/update"]) api.use(p, requireAdmin);
  api.use(securityRoutes(db, config.updateUrl)); // signature, activity log, new version
  for (const p of ["/expenses", "/bank", "/profit", "/profit.xlsx"]) api.use(p, requireAdmin);
  api.use(bookRoutes(db, files, options.payroll)); // office expenses, bank statements, profit summary
  api.use("/tally", requireAdmin, tallyRoutes(db, options.payroll));
  if (options.payroll) api.use("/payroll", requireAdmin, payrollRoutes(db, mailer));
  if (options.singleAdmin) {
    api.use("/users", () => {
      throw new HttpError(403, "This software has one administrator account and no staff accounts");
    });
  } else api.use("/users", requireAdmin, userRoutes(db));
  api.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  app.use("/api", api);

  // In production the built React app (client/dist) is served by this same server.
  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "client", "dist");
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  app.use(errorHandler);
  return app;
}
