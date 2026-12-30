import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import "dotenv/config";

const isTest = process.env.NODE_ENV === "test";
const isProd = process.env.NODE_ENV === "production";

// Set by the Windows installer. Everything the app stores (database, backups,
// logs, login secret) lives here, outside the program folder, so upgrades never touch it.
const dataDir = process.env.DATA_DIR || null;

function loadJwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (isTest) return "test-secret";
  if (dataDir) {
    // Installed mode: generate a random secret once and keep it, so logins survive restarts.
    const file = path.join(dataDir, "jwt-secret.txt");
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
    const secret = crypto.randomBytes(48).toString("hex");
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
  if (isProd) throw new Error("JWT_SECRET must be set in production");
  return "dev-only-change-me";
}

const on = (v: string | undefined) => v === "true" || v === "1";

/**
 * "classic": centred heading, black on white. "royal": the same in royal blue on ivory with a gold rule.
 * "letterhead": the firm's printed letterhead (contact details left, logo right, watermark, registration line at the foot).
 */
export const DOCUMENT_STYLES = ["classic", "royal", "letterhead"] as const;
export type DocumentStyle = (typeof DOCUMENT_STYLES)[number];

export interface AppOptions {
  /** The name on the login page, the menu and the browser tab. */
  name: string;
  /** One administrator account and no staff accounts: only the first administrator can log in, and no account can be added. */
  singleAdmin: boolean;
  /** Payroll (employees, salaries, partners' remuneration) is shown and available. */
  payroll: boolean;
  /** How bills look until an administrator chooses in Settings. */
  documentStyle: DocumentStyle;
}

export const config = {
  // What differs between one installed copy and another. The installer writes these for each firm's edition.
  app: {
    name: process.env.APP_NAME?.trim() || "Billing Software",
    singleAdmin: on(process.env.SINGLE_ADMIN),
    payroll: on(process.env.PAYROLL),
    documentStyle: DOCUMENT_STYLES.find((d) => d === process.env.DOCUMENT_STYLE) ?? "classic",
  } as AppOptions,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "pglite:./.data",
  dataDir,
  // Where each client's folder (details + bills) is kept as a readable backup. Set CLIENT_FILES_DIR to change it.
  clientFilesDir: isTest
    ? null
    : process.env.CLIENT_FILES_DIR || (dataDir ? path.join(dataDir, "ClientFiles") : path.resolve("client-files")),
  // Where database backups are written first (then copied to the second location chosen in Settings).
  backupDir: isTest ? null : process.env.BACKUP_DIR || (dataDir ? path.join(dataDir, "backups") : path.resolve("backups")),
  // A folder with the firm's logo.svg, mark.svg and firm.json, put there by its own edition's installer. Used until others are uploaded.
  brandDir: process.env.BRAND_DIR || null,
  // Address of a small public file with the newest version's number (lib/updates.ts). Empty: the software does not look.
  updateUrl: process.env.UPDATE_URL?.trim() || null,
  jwtSecret: loadJwtSecret(),
  jwtExpiresIn: "8h" as const,
};
