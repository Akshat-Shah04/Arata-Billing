import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, apiUpload } from "../api";
import { useAuth } from "../auth";
import BackupTools from "../components/BackupTools";
import SignatureCard from "../components/SignatureCard";
import AccountCard from "../components/AccountCard";
import BrandMark from "../components/BrandMark";
import Icon, { type IconName } from "../components/Icon";
import About from "../components/About";
import { More, Row, Rows, type Tone } from "../components/Rows";
import Segmented from "../components/Segmented";
import { ThemeChooser } from "../components/ThemeToggle";
import { gstinNote } from "../people";
import { setPref, usePref } from "../prefs";
import { useThemeChoice } from "../theme";
import MailSettings from "../components/MailSettings";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import { useLoad, useLogoUrl } from "../hooks";
import { prepareLogo } from "../logoImage";
import type { BackupStatus, Settings } from "../types";

// The same limits the server enforces.
const PAYMENT_LIMITS: Partial<Record<keyof Settings, number>> = {
  bank_account_holder: 150, bank_name: 150, bank_account_number: 30, bank_ifsc: 15, bank_branch: 150, upi_id: 100,
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const when = (t: string | null) => (t ? new Date(t).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "never");

const PAYMENT_FIELDS: [keyof Settings, string][] = [
  ["bank_account_holder", "Account holder name"],
  ["bank_name", "Bank name"],
  ["bank_account_number", "Account number"],
  ["bank_ifsc", "IFSC code"],
  ["bank_branch", "Branch"],
  ["upi_id", "UPI ID"],
];

interface FilesStatus {
  enabled: boolean;
  dir: string | null;
  lastError: string | null;
  lastSync: string | null;
}

/** What is filled in, in a few words, and what is not. */
const gaps = (list: [string, unknown][]) => { const g = list.filter(([, v]) => !v).map(([k]) => k); return g.length ? `Still missing: ${g.join(", ")}` : ""; };
const LOOKS = { letterhead: "Your letterhead", royal: "Royal blue on ivory", classic: "Black on white" };
type Part = "firm" | "billing" | "payment" | "signature" | "visits" | "email" | "backups" | "folders" | "login" | "look" | "about";
const PART_NAMES: Record<Part, string> = { firm: "Firm", billing: "Billing", payment: "Payment details", signature: "Signature", visits: "People who come in", email: "Email", backups: "Backups", folders: "Client folders", login: "Your login", look: "How it looks", about: "Version, licence and terms" };

export default function SettingsPage() {
  const { setMark } = useAuth();
  const [params] = useSearchParams();
  const asked = params.get("open");
  const part = asked && asked in PART_NAMES ? (asked as Part) : null;
  const [form, setForm] = useState<Settings | null>(null);
  const [rate, setRate] = useState("18");
  const [terms, setTerms] = useState("15");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const [logoBusy, setLogoBusy] = useState(false);
  const [logoMsg, setLogoMsg] = useState("");
  const [logoError, setLogoError] = useState("");
  const logoUrl = useLogoUrl(form?.has_logo, form?.logo_version);

  const [files, setFiles] = useState<FilesStatus | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildMsg, setRebuildMsg] = useState("");

  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [copyDir, setCopyDir] = useState("");
  const [backupBusy, setBackupBusy] = useState<"" | "save" | "run">("");
  const [backupMsg, setBackupMsg] = useState("");
  const [backupError, setBackupError] = useState("");

  useEffect(() => {
    api<Settings>("/settings")
      .then((s) => {
        setForm(s);
        setRate(String(s.gst_rate_percent));
        setTerms(String(s.payment_terms_days));
      })
      .catch((e: Error) => setError(e.message));
    api<FilesStatus>("/client-files/status").then(setFiles).catch(() => setFiles(null));
    api<BackupStatus>("/backup/status")
      .then((b) => {
        setBackup(b);
        setCopyDir(b.copyDir ?? "");
      })
      .catch(() => setBackup(null));
  }, []);

  // The logo is saved the moment it is chosen (it does not wait for "Save").
  async function chooseLogo(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // lets the same file be chosen again later
    if (!file) return;
    setLogoBusy(true);
    setLogoMsg("");
    setLogoError("");
    try {
      const s = await apiUpload<Settings>("/settings/logo", await prepareLogo(file));
      setForm((f) => (f ? { ...f, has_logo: s.has_logo, logo_built_in: s.logo_built_in, logo_version: s.logo_version } : f));
      setLogoMsg("Logo saved. It is in the menu and on every bill.");
      window.dispatchEvent(new Event("firm-changed"));
    } catch (err) {
      setLogoError((err as Error).message);
    } finally {
      setLogoBusy(false);
    }
  }

  // The small mark, for the menu, the browser tab and the letterhead's watermark. Saved the moment it is chosen.
  async function chooseMark(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLogoBusy(true);
    setLogoMsg("");
    setLogoError("");
    try {
      const s = await apiUpload<Settings>("/settings/mark", await prepareLogo(file));
      setForm((f) => (f ? { ...f, has_mark: s.has_mark, mark_version: s.mark_version } : f));
      setMark(s.mark_version);
      setLogoMsg("Mark saved.");
    } catch (err) {
      setLogoError((err as Error).message);
    } finally {
      setLogoBusy(false);
    }
  }

  async function removeLogo() {
    if (!window.confirm("Remove the logo from all bills?")) return;
    setLogoBusy(true);
    setLogoMsg("");
    setLogoError("");
    try {
      const s = await api<Settings>("/settings/logo", { method: "DELETE" });
      setForm((f) => (f ? { ...f, has_logo: s.has_logo, logo_built_in: s.logo_built_in, logo_version: s.logo_version } : f));
      setLogoMsg("Logo removed.");
      window.dispatchEvent(new Event("firm-changed"));
    } catch (err) {
      setLogoError((err as Error).message);
    } finally {
      setLogoBusy(false);
    }
  }

  async function rebuild() {
    setRebuilding(true);
    setRebuildMsg("");
    try {
      const r = await api<FilesStatus & { clients: number }>("/client-files/rebuild", { method: "POST" });
      setFiles(r);
      setRebuildMsg(r.lastError ? "" : `Done: ${plural(r.clients, "client folder", "client folders")} written.`);
    } catch (err) {
      setRebuildMsg((err as Error).message);
    } finally {
      setRebuilding(false);
    }
  }

  async function saveCopyDir() {
    setBackupBusy("save");
    setBackupMsg("");
    setBackupError("");
    try {
      const b = await api<BackupStatus>("/backup/location", { method: "PUT", body: { copy_dir: copyDir } });
      setBackup(b);
      setCopyDir(b.copyDir ?? "");
      setBackupMsg(b.copyDir ? "Second backup location saved. Press Back up now to make the first copy there." : "Second backup location turned off.");
    } catch (err) {
      setBackupError((err as Error).message);
    } finally {
      setBackupBusy("");
    }
  }

  async function runBackup() {
    setBackupBusy("run");
    setBackupMsg("");
    setBackupError("");
    try {
      const r = await api<{ result: { errors: string[] }; status: BackupStatus }>("/backup/run", { method: "POST" });
      setBackup(r.status);
      if (r.result.errors.length) setBackupError(r.result.errors.join(" "));
      else setBackupMsg("Backup finished.");
    } catch (err) {
      setBackupError((err as Error).message);
    } finally {
      setBackupBusy("");
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const gst_rate_percent = Number(rate);
    if (rate.trim() === "" || Number.isNaN(gst_rate_percent) || gst_rate_percent < 0 || gst_rate_percent > 100) {
      setError("GST rate must be a number between 0 and 100");
      return;
    }
    const payment_terms_days = Number(terms);
    if (!/^\d{1,3}$/.test(terms.trim()) || payment_terms_days > 365) {
      setError("Payment terms must be a whole number of days, from 0 to 365");
      return;
    }
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const s = await api<Settings>("/settings", { method: "PUT", body: { ...form, gst_rate_percent, payment_terms_days } });
      setForm(s);
      setSaved(true);
      window.dispatchEvent(new Event("firm-changed"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const gstin = gstinNote(form?.org_gstin ?? "", "");
  const mail = useLoad(() => api<{ configured: boolean; smtp_from: string }>("/settings/mail"), `mail|${part}`);
  const sign = useLoad(() => api<{ stored: boolean; readable: boolean; where: string[] }>("/signature"), `sign|${part}`);
  const hours = useLoad(() => api<{ hours: { from: number; till: number; check_days: number }; hours_text: string }>("/visits"), `hours|${part}`);
  const computers = useLoad(() => api<{ items?: unknown[]; computers?: unknown[] }>("/office/computers"), "computers");
  const me = useLoad(() => api<{ username: string; email: string | null }>("/auth/account"), `me|${part}`);
  const update = useLoad(() => api<{ newer: boolean; latest: string | null; current: string }>("/update"), "update");
  const theme = useThemeChoice(), cursor = usePref("cursor"), lines = usePref("lines");
  useEffect(() => { setSaved(false); setError(""); setLogoMsg(""); setLogoError(""); setBackupMsg(""); setBackupError(""); }, [part]);

  if (!form) return error ? <Message kind="error">{error}</Message> : <p className="muted">Loading…</p>;
  const notices = <>{error && <Message kind="error">{error}</Message>}{saved && <Message kind="notice">Saved.</Message>}</>;
  const saveButton = <button className="primary" disabled={saving || !!gstin?.bad}>{saving ? "Saving…" : "Save"}</button>;

  if (part === "firm" || part === "billing" || part === "payment")
    return (
      <form onSubmit={save}>
        <PageHeader title={PART_NAMES[part]} subtitle={{ firm: "Printed on bills, receipts and payslips.", billing: "How new bills are made.", payment: "How clients pay you. Printed on bills and written in reminders." }[part]}>{saveButton}</PageHeader>
        {notices}
        {part === "firm" && (<>
        <div className="card">
          <div className="grid two">
            <div className="field">
              <label htmlFor="o-name">Firm name</label>
              <input id="o-name" maxLength={150} value={form.org_name} onChange={(e) => setForm({ ...form, org_name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="o-gstin">Firm GSTIN</label>
              <input id="o-gstin" maxLength={15} style={{ textTransform: "uppercase" }} value={form.org_gstin} onChange={(e) => setForm({ ...form, org_gstin: e.target.value.toUpperCase() })} aria-invalid={gstin?.bad || undefined} />
              {gstin && <div className="hint" style={{ color: gstin.bad ? "var(--danger)" : undefined }}>{gstin.text}</div>}
            </div>
          </div>
          <div className="field" style={{ marginTop: ".85rem" }}>
            <label htmlFor="o-tagline">Line under the firm name</label>
            <input id="o-tagline" maxLength={150} placeholder="e.g. Tax Consultants" value={form.org_tagline} onChange={(e) => setForm({ ...form, org_tagline: e.target.value })} />
          </div>
          <div className="field" style={{ marginTop: ".85rem" }}>
            <label htmlFor="o-addr">Address, printed line by line</label>
            <textarea id="o-addr" className="address" rows={3} placeholder={"Office number and building\nRoad and area\nCity and PIN code"} maxLength={300} value={form.org_address} onChange={(e) => setForm({ ...form, org_address: e.target.value })} />
          </div>
          <div className="grid two" style={{ marginTop: ".85rem" }}>
            <div className="field">
              <label htmlFor="o-mobile">Mobile number</label>
              <input
                id="o-mobile"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="10 digits, e.g. 9825012345"
                value={form.org_mobile}
                onChange={(e) => setForm({ ...form, org_mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })}
              />
              {form.org_mobile && form.org_mobile.length !== 10 && <div className="hint">{10 - form.org_mobile.length} more digits needed</div>}
            </div>
            <div className="field">
              <label htmlFor="o-mobile2">Second mobile number (optional)</label>
              <input id="o-mobile2" type="tel" inputMode="numeric" maxLength={10} value={form.org_mobile2} onChange={(e) => setForm({ ...form, org_mobile2: e.target.value.replace(/\D/g, "").slice(0, 10) })} />
            </div>
            <div className="field">
              <label htmlFor="o-email">Firm email</label>
              <input id="o-email" type="email" maxLength={150} placeholder="office@yourfirm.in" value={form.org_email} onChange={(e) => setForm({ ...form, org_email: e.target.value.trim() })} />
            </div>
            <div className="field">
              <label htmlFor="o-reg">Registration line</label>
              <input id="o-reg" maxLength={200} placeholder="e.g. LLPIN: AAA-0000 | Registered with limited liability" value={form.org_registration} onChange={(e) => setForm({ ...form, org_registration: e.target.value })} />
              <div className="hint">Printed at the foot of the letterhead style, after the firm name.</div>
            </div>
            <div className="field">
              <label htmlFor="o-state">State (with GST state code)</label>
              <input id="o-state" maxLength={60} placeholder="e.g. GUJARAT(24)" style={{ textTransform: "uppercase" }} value={form.org_state} onChange={(e) => setForm({ ...form, org_state: e.target.value.toUpperCase() })} />
            </div>
            <div className="field">
              <label htmlFor="o-signatory">Signatory name</label>
              <input id="o-signatory" maxLength={100} placeholder="Printed under “For, firm name”" value={form.signatory_name} onChange={(e) => setForm({ ...form, signatory_name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="o-juris">Jurisdiction (city)</label>
              <input id="o-juris" maxLength={100} placeholder="e.g. Ahmedabad" value={form.jurisdiction} onChange={(e) => setForm({ ...form, jurisdiction: e.target.value })} />
              <div className="hint">{form.jurisdiction.trim() ? `Bills say “Subject to ${form.jurisdiction.trim()} jurisdiction.”` : "Leave empty to print no jurisdiction line."}</div>
            </div>
          </div>

          <div style={{ marginTop: "1.25rem" }}>
            <label>Logo</label>
            {logoError && <Message kind="error">{logoError}</Message>}
            {logoMsg && <Message kind="notice">{logoMsg}</Message>}
            <div className="row">
              {logoUrl ? <img className="logo-preview" src={logoUrl} alt="Current logo" /> : <span className="muted small">No logo yet.</span>}
              <div className="row">
                <label className="btn" style={{ margin: 0, cursor: logoBusy ? "wait" : "pointer", color: "var(--text)", font: "var(--t-callout)", fontWeight: 500 }}>
                  {logoBusy ? "Working…" : form.has_logo ? "Change logo…" : "Upload logo…"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={chooseLogo}
                    disabled={logoBusy}
                    style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
                    aria-label="Choose logo file"
                  />
                </label>
                {form.has_logo && !form.logo_built_in && (
                  <button type="button" className="danger" onClick={removeLogo} disabled={logoBusy}>
                    Remove
                  </button>
                )}
              </div>
            </div>
            <div className="row" style={{ marginTop: "0.9rem" }}>
              <BrandMark size={44} />
              <label className="btn" style={{ margin: 0, cursor: logoBusy ? "wait" : "pointer", color: "var(--text)", font: "var(--t-callout)", fontWeight: 500 }}>
                  {form.has_mark ? "Change mark…" : "Upload small mark…"}
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseMark} disabled={logoBusy} style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} aria-label="Choose mark file" />
                </label>
              <span className="muted small">A square symbol for the menu, the browser tab and the letterhead’s watermark.</span>
            </div>
          </div>
        </div>
        <p className="section-foot">All of these are printed on every bill and PDF. The logo is saved as soon as you choose it. PNG or JPEG (WebP is converted). Large images are shrunk automatically.</p>

        </>)}
        {part === "billing" && (<>
        <div className="card">
          <div className="grid">
            <div className="field">
              <label htmlFor="o-terms">Payment terms (days)</label>
              <input id="o-terms" inputMode="numeric" maxLength={3} value={terms} onChange={(e) => setTerms(e.target.value)} />
              <div className="hint">New bills are due this many days after the bill date.</div>
            </div>
            <div className="field">
              <label htmlFor="o-cc">WhatsApp country code</label>
              <input id="o-cc" inputMode="numeric" maxLength={4} value={form.default_country_code} onChange={(e) => setForm({ ...form, default_country_code: e.target.value.replace(/\D/g, "") })} />
              <div className="hint">Added in front of 10-digit phone numbers. 91 is India.</div>
            </div>
            <div className="field">
              <label htmlFor="o-style">Look of bills and receipts</label>
              <select id="o-style" value={form.document_style} onChange={(e) => setForm({ ...form, document_style: e.target.value as Settings["document_style"] })}>
                <option value="letterhead">Your letterhead (logo at the right)</option>
                <option value="royal">Royal blue on ivory</option>
                <option value="classic">Black on white</option>
              </select>
            </div>
          </div>
          <div style={{ marginTop: "1.1rem", paddingTop: "1rem", borderTop: "0.5px solid var(--separator)" }}>
            <label className="check">
              <input type="checkbox" checked={form.gst_enabled} disabled={!form.gst_enabled && !form.org_gstin} onChange={(e) => setForm({ ...form, gst_enabled: e.target.checked })} />
              Charge GST on new bills
            </label>
            {!form.org_gstin && <div className="hint">Only a firm registered under GST may charge it. Enter the firm&apos;s GSTIN under Firm first.</div>}
            <div className="grid" style={{ marginTop: ".75rem", maxWidth: 440 }}>
              <div className="field">
                <label htmlFor="o-rate">GST rate (%)</label>
                <input id="o-rate" inputMode="decimal" disabled={!form.gst_enabled} value={rate} onChange={(e) => setRate(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="o-sac">Service code (SAC)</label>
                <input id="o-sac" inputMode="numeric" maxLength={8} disabled={!form.gst_enabled} value={form.sac_code} onChange={(e) => setForm({ ...form, sac_code: e.target.value.replace(/\D/g, "") })} />
                <div className="hint">9982 is legal and accounting services.</div>
              </div>
            </div>
            {form.gst_enabled && <div className="hint">Bills with GST are headed Tax Invoice and show CGST and SGST, or IGST when the client&apos;s GSTIN is of another state. A client without a GSTIN is taken as being in your state. E-invoices with an IRN are not made here.</div>}
          </div>
        </div>
        <p className="section-foot">Changes apply to bills created after you save. Existing bills keep their own GST rate and due date.</p>

        </>)}
        {part === "payment" && (<>
        <div className="card">
          <div className="grid">
            {PAYMENT_FIELDS.map(([key, label]) => (
              <div className="field" key={key}>
                <label htmlFor={`p-${key}`}>{label}</label>
                <input id={`p-${key}`} maxLength={PAYMENT_LIMITS[key]} value={String(form[key] ?? "")} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
              </div>
            ))}
          </div>
          <div className="field" style={{ marginTop: ".85rem" }}>
            <label htmlFor="p-instructions">Other payment instructions</label>
            <textarea
              id="p-instructions"
              maxLength={500}
              rows={2}
              placeholder="e.g. Cheques in favour of Shah & Associates. Please quote the bill number when paying."
              value={form.payment_instructions}
              onChange={(e) => setForm({ ...form, payment_instructions: e.target.value })}
            />
          </div>
        </div>
        <p className="section-foot">Anything left empty is not printed. If everything is empty, bills show no payment section.</p>
        </>)}
      </form>
    );
  if (part)
    return (
      <>
        <PageHeader title={PART_NAMES[part]} subtitle={{ signature: "Drawn into PDFs only, behind your login password.", visits: "For clients who come without an appointment.", email: "For receipts, reminders and a forgotten password.", backups: "A copy every day by itself. The 14 newest are kept in each place.", folders: "Each client's details and bills, in folders you can open without this software.", login: "Your name, email and password.", look: "Kept on this computer. Others choose their own.", about: "What this software is, and what it can and can't be used for." }[part]} />
        {part === "signature" && <SignatureCard />}
        {part === "login" && <AccountCard />}
        {part === "email" && <MailSettings />}
        {part === "visits" && hours.data && <Hours start={hours.data.hours} onSaved={hours.reload} />}
        {part === "look" && <Look />}
        {part === "about" && <About />}
        {part === "backups" && backup && (<>
<div className="card">
            {backup.enabled ? (
              <>
                <dl className="facts" style={{ marginBottom: "1rem" }}>
                  <dt>Last backup</dt>
                  <dd>{when(backup.lastRunAt)}</dd>
                  <dt>Kept on this PC in</dt>
                  <dd>
                    <span className="path">{backup.backupDir}</span>
                  </dd>
                  <dt>Second copy</dt>
                  <dd>{backup.copyDir ? when(backup.lastCopyAt) : "not set up"}</dd>
                </dl>
                {!backup.canBackUpDatabase && (
                  <Message kind="info">This server uses a separate PostgreSQL database, which must be backed up with pg_dump. Client folders are still copied.</Message>
                )}
                {backup.lastError && <Message kind="error">The last backup had a problem: {backup.lastError}</Message>}
                {backupError && <Message kind="error">{backupError}</Message>}
                {backupMsg && <Message kind="notice">{backupMsg}</Message>}
                {!backup.copyDir && (
                  <Message kind="warn">
                    Backups are only on this PC. If its disk fails they are lost too. Add a second location below: a USB drive, a
                    network folder, or a OneDrive / Google Drive folder.
                  </Message>
                )}
                <div className="field">
                  <label htmlFor="b-copy">Second backup location</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <input id="b-copy" maxLength={500} placeholder="e.g. E:\Billing Backups or \\office-server\backups" value={copyDir} onChange={(e) => setCopyDir(e.target.value)} />
                    <button type="button" onClick={saveCopyDir} disabled={backupBusy !== "" || copyDir === (backup.copyDir ?? "")}>
                      {backupBusy === "save" ? "Checking…" : "Save"}
                    </button>
                  </div>
                  <div className="hint">A full folder path on the computer this software is installed on. Leave empty and save to turn the second copy off.</div>
                </div>
                <button type="button" style={{ marginTop: "1rem" }} onClick={runBackup} disabled={backupBusy !== "" || backup.running}>
                  <Icon name="backup" />
                  {backupBusy === "run" || backup.running ? "Backing up…" : "Back up now"}
                </button>
                {backup.canBackUpDatabase && <BackupTools status={backup} onStatus={setBackup} />}
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Automatic backups are not set up on this server.
              </p>
            )}
          </div>
          <p className="section-foot">A backup runs every day automatically. The 14 most recent are kept in each place.</p>
        </>)}
        {part === "folders" && files && (<>
          <div className="card">
            {files.enabled ? (
              <>
                <p>Every client has a folder with their details and a copy of each bill, updated whenever a client or bill is saved.</p>
                <p className="small">
                  Location: <span className="path">{files.dir}</span>
                </p>
                {files.lastError ? (
                  <Message kind="error">
                    The last update failed: {files.lastError}. Bills are still saved in the database. Check that the folder exists, is not full,
                    and can be written to, then press Rebuild.
                  </Message>
                ) : (
                  <p className="muted small">{files.lastSync ? `Last updated ${when(files.lastSync)}.` : "Working normally."}</p>
                )}
                {rebuildMsg && <Message kind="notice">{rebuildMsg}</Message>}
                <button type="button" onClick={rebuild} disabled={rebuilding}>
                  <Icon name="folder" />
                  {rebuilding ? "Rebuilding…" : "Rebuild all client folders"}
                </button>
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Client folders are switched off on this server.
              </p>
            )}
          </div>
        </>)}
      </>
    );
  const tone = (gap: string): [Tone, string] => (gap ? ["warn", "Look at it"] : ["ok", "Ready"]);
  const firmGap = gaps([["address", form.org_address.trim()], ["mobile", form.org_mobile], ["logo", form.has_logo]]);
  const payGap = form.upi_id || form.bank_account_number ? "" : "Still missing: UPI or a bank account";
  const signGap = sign.data && !sign.data.stored ? "Still missing: a signature. PDFs are signed by hand" : sign.data && !sign.data.readable ? "Saved on another computer. Upload it again" : "";
  const backGap = backup?.enabled && !backup.copyDir ? "Still missing: a second copy on another disk" : (backup?.lastError ?? "");
  const line = (icon: IconName, a: string, b: string, [t, d]: [Tone, string], to: string) => <Row icon={icon} a={a} b={b} tone={t} d={d} to={to} />;
  const count = (computers.data?.items ?? computers.data?.computers ?? []).length;
  return (
    <>
      <PageHeader title="Settings" subtitle="Press a line to open it." />
      <div className="cols">
        <div>
          <Rows title="Firm and bills" dw="150px">
            {line("firm", "Firm", firmGap || [form.org_name, form.org_tagline].filter(Boolean).join(", "), form.org_name ? tone(firmGap) : ["danger", "Fill this in"], "/settings?open=firm")}
            {line("sheet", "Billing", `Due ${form.payment_terms_days} days after the bill, ${form.gst_enabled ? `GST ${form.gst_rate_percent}%` : "no GST"}, ${LOOKS[form.document_style].toLowerCase()}`, ["ok", "Ready"], "/settings?open=billing")}
            {line("qr", "Payment details", payGap || [form.upi_id && `UPI ${form.upi_id}`, form.bank_name && `${form.bank_name}, ending ${form.bank_account_number.slice(-4)}`].filter(Boolean).join(", "), tone(payGap), "/settings?open=payment")}
            {line("pencil", "Signature", signGap || `On ${sign.data?.where.length ?? 0} kinds of documents`, tone(signGap), "/settings?open=signature")}
          </Rows>
          <Rows title="Office and data" dw="150px">
            {line("door", "People who come in", hours.data ? `Longer work is kept for ${hours.data.hours_text}. Check looks ${hours.data.hours.check_days} days ahead` : "", ["ok", "Ready"], "/settings?open=visits")}
            {line("mail", "Email", mail.data?.configured ? `Sends from ${mail.data.smtp_from}` : "Still missing: your mail server", mail.data?.configured ? ["ok", "Ready"] : ["warn", "Not set up"], "/settings?open=email")}
            {backup && line("copy", "Backups", backGap || `Last one ${when(backup.lastRunAt)}${backup.locked ? ", locked with a password" : ""}`, tone(backGap), "/settings?open=backups")}
            {files && line("folder", "Client folders", files.lastError ? files.lastError : files.enabled ? (files.dir ?? "") : "Switched off", files.lastError ? ["danger", "Look at it"] : ["ok", "Ready"], "/settings?open=folders")}
            {line("screen", "Computers", count ? `${count} ${count === 1 ? "computer" : "computers"} connected` : "Only this one", ["ok", "Ready"], "/office?tab=computers")}
            {line("lock", "Your login", [me.data?.username, me.data?.email || "no email for a forgotten password"].filter(Boolean).join(", "), me.data && !me.data.email ? ["warn", "Look at it"] : ["ok", "Ready"], "/settings?open=login")}
          </Rows>
          <Rows title="How it looks" side="On this computer" dw="150px">
            {line("half", "Light or dark", { light: "Pearl and navy", dark: "Black with blue light", system: "As this computer is set" }[theme], ["neutral", { light: "Light", dark: "Dark", system: "As computer" }[theme]], "/settings?open=look")}
            {line("arrow", "Light at the mouse", "A small ring that shows where the mouse is", ["neutral", cursor ? "On" : "Off"], "/settings?open=look")}
            {line("waves", "Moving lines", "Three faint lines behind the pages", ["neutral", lines ? "On" : "Off"], "/settings?open=look")}
          </Rows>
        </div>
        <div className="side">
          <More items={[
            { icon: "tick", text: "Setup, step by step", to: "/setup" },
            { icon: "clock", text: "Everything that was changed", to: "/activity" },
            { icon: "copy", text: backupBusy === "run" ? "Backing up…" : "Back up now", onClick: () => void runBackup() },
            { icon: "shield", text: "Is a document really ours?", to: "/settings?open=signature" },
            { icon: "again", text: update.data?.newer ? `Version ${update.data.latest} is out` : `Version ${__APP_VERSION__}`, to: "/settings?open=about" },
            { icon: "book", text: "Licence and terms", to: "/settings?open=about" },
          ]} />
          {backupMsg && <Message kind="notice">{backupMsg}</Message>}
          {backupError && <Message kind="error">{backupError}</Message>}
        </div>
      </div>
    </>
  );
}

const clock = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
function Hours({ start, onSaved }: { start: { from: number; till: number; check_days: number }; onSaved: () => void }) {
  const [f, setF] = useState(start);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const list = Array.from({ length: 17 }, (_x, i) => i + 6);
  const save = () => { setMsg(""); setError(""); api("/visits/hours", { method: "PUT", body: f }).then(() => { setMsg("Saved."); onSaved(); }).catch((e: Error) => setError(e.message)); };
  return (
    <div className="card">
      {error && <Message kind="error">{error}</Message>}{msg && <Message kind="notice">{msg}</Message>}
      <p>Short things, such as giving papers, paying or signing, are done at once. Longer work is kept for these hours every day, so that the work already promised to others goes on and nobody is sent away.</p>
      <div className="grid">
        <div className="field"><label htmlFor="h-from">From</label><select id="h-from" value={f.from} onChange={(e) => setF({ ...f, from: Number(e.target.value) })}>{list.slice(0, -1).map((h) => <option key={h} value={h}>{clock(h)}</option>)}</select></div>
        <div className="field"><label htmlFor="h-till">Until</label><select id="h-till" value={f.till} onChange={(e) => setF({ ...f, till: Number(e.target.value) })}>{list.slice(1).map((h) => <option key={h} value={h}>{clock(h)}</option>)}</select></div>
        <div className="field"><label htmlFor="h-days">Check on Status looks ahead (days)</label><input id="h-days" type="number" min={1} max={60} value={f.check_days} onChange={(e) => setF({ ...f, check_days: Number(e.target.value) })} /></div>
      </div>
      <button type="button" className="primary" style={{ marginTop: "1.1rem" }} disabled={f.till <= f.from} onClick={save}>Save</button>
    </div>
  );
}
function Look() {
  const cursor = usePref("cursor"), lines = usePref("lines");
  return (
    <div className="card">
      <div className="setting-line"><div><strong>Light or dark</strong><p className="muted">Light is pearl and navy. Dark is black with blue light. Bills are white paper in both.</p></div><ThemeChooser /></div>
      <div className="setting-line"><div><strong>Light at the mouse</strong><p className="muted">A small ring that goes with the mouse, so that it is found at once.</p></div><Segmented label="Light at the mouse" value={cursor ? "on" : "off"} onChange={(v) => setPref("cursor", v === "on")} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} /></div>
      <div className="setting-line"><div><strong>Moving lines</strong><p className="muted">Three faint lines that drift behind the pages. Switch them off on an older computer.</p></div><Segmented label="Moving lines" value={lines ? "on" : "off"} onChange={(v) => setPref("lines", v === "on")} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} /></div>
    </div>
  );
}
