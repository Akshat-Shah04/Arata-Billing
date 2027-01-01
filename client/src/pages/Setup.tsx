import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import AccountCard from "../components/AccountCard";
import EmailGuide from "../components/EmailGuide";
import Icon from "../components/Icon";
import type { Shell } from "../components/Layout";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import type { BackupStatus, Settings } from "../types";

export interface SetupItem { key: string; title: string; state: "done" | "missing" | "problem" | "skipped"; required: boolean; detail: string; why: string; skippable: boolean }
export interface SetupState { items: SetupItem[]; needed: number; problems: number; fresh: boolean }

const STATE: Record<SetupItem["state"], string> = { done: "Done", missing: "To do", problem: "Problem", skipped: "Not needed" };

/** The first page after installing: every step as a flow chart, each one filled in right here, and a check that nothing is missing. */
export default function Setup() {
  const { app, setMark } = useAuth();
  const { setup: s, setSetup } = useOutletContext<Shell>();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const chosen = useRef(false);

  const reload = () => api<SetupState>("/setup").then(setSetup).catch((e: Error) => setError(e.message));
  // Start on the first step that is still to do; after that, only the user moves.
  useEffect(() => {
    if (!s || chosen.current) return;
    chosen.current = true;
    setOpen((s.items.find((i) => i.required && (i.state === "missing" || i.state === "problem")) ?? null)?.key ?? null);
  }, [s]);
  if (!s) return error ? <Message kind="error">{error}</Message> : <p className="muted">Checking…</p>;

  const next = () => {
    void reload().then(() => undefined);
    const rest = s.items.filter((i) => i.key !== open && (i.state === "missing" || i.state === "problem"));
    setOpen((rest.find((i) => i.required) ?? null)?.key ?? null);
  };
  async function runCheck() {
    setBusy(true);
    setError("");
    try {
      setSetup(await api<SetupState>("/setup/check", { method: "POST" }));
      setChecked(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function skip(key: string, skipped: boolean) {
    setError("");
    try {
      setSetup(await api<SetupState>("/setup/skip", { method: "PUT", body: { key, skipped } }));
      if (skipped) setOpen(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const forms: Record<string, ReactNode> = {
    firm: <SettingsFields fields={FIRM} onSaved={next} setMark={setMark} />,
    payment: <SettingsFields fields={PAYMENT} onSaved={next} setMark={setMark} />,
    gst: <SettingsFields fields={GST} onSaved={next} setMark={setMark} />,
    account: <AccountCard bare onSaved={next} />,
    mail: <EmailGuide onDone={reload} />,
    backup: <BackupPlace onSaved={next} />,
    folders: <Go to="/settings">Open Settings → Client folders</Go>,
    key: <LostKey onDone={reload} />,
    logo: <Go to="/settings">Upload it in Settings</Go>,
    services: <Go to="/services">Add services</Go>,
    clients: <Go to="/clients">Add clients</Go>,
    contacts: <Go to="/clients">Open Clients</Go>,
    reminders: <Go to="/reminders">Open Reminders and press “Automatic emails”</Go>,
    payroll: <Go to="/payroll">Open Payroll</Go>,
  };
  const required = s.items.filter((i) => i.required);
  const extra = s.items.filter((i) => !i.required);

  const step = (i: SetupItem, n: number) => (
    <li key={i.key} id={`setup-${i.key}`} className={`setup-step ${i.state}`}>
      <button type="button" className="setup-head" aria-expanded={open === i.key} onClick={() => setOpen(open === i.key ? null : i.key)}>
        <span className="step-no" aria-hidden="true">
          {i.state === "done" ? <Icon name="check" /> : i.state === "problem" ? "!" : n}
        </span>
        <span className="grow">
          <strong>{i.title}</strong>
          <span className="small">{i.detail}</span>
        </span>
        <span className={`badge ${i.state === "done" ? "ok" : i.state === "problem" ? "danger" : i.state === "skipped" || !i.required ? "neutral" : "warn"}`}>{i.state === "missing" && !i.required ? "Optional" : STATE[i.state]}</span>
      </button>
      {open === i.key && (
        <div className="setup-body">
          <p className="muted small">{i.why}</p>
          {i.state === "skipped" ? (
            <button type="button" onClick={() => skip(i.key, false)}>
              Set it up after all
            </button>
          ) : (
            <>
              {forms[i.key]}
              {i.skippable && i.state !== "done" && (
                <button type="button" className="link" style={{ marginTop: "0.9rem", display: "block" }} onClick={() => skip(i.key, true)}>
                  I don’t need this
                </button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );

  return (
    <>
      <PageHeader title="Setup" subtitle={`Get ${app.name} ready, one step at a time. You can stop and come back: everything is saved as you go.`}>
        <button className="primary" onClick={runCheck} disabled={busy}>
          <Icon name="check" />
          {busy ? "Checking…" : "Check everything"}
        </button>
      </PageHeader>
      {error && <Message kind="error">{error}</Message>}
      {s.needed ? (
        <Message kind={s.problems ? "error" : "warn"}>
          <strong>
            {s.needed} {s.needed === 1 ? "thing still needs" : "things still need"} your attention:
          </strong>{" "}
          {required.filter((i) => i.state === "missing" || i.state === "problem").map((i) => i.title).join(", ")}.
        </Message>
      ) : (
        <Message kind="notice">
          <strong>Everything needed is in place.</strong> {checked ? "Email and backups were tried just now and work." : "Press “Check everything” to try out email and backups."}
        </Message>
      )}

      <nav className="flow" aria-label="Setup steps">
        {required.map((i, n) => (
          <button type="button" key={i.key} className={i.state} onClick={() => { setOpen(i.key); document.getElementById(`setup-${i.key}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }}>
            <span>{i.state === "done" ? "✓" : i.state === "problem" ? "!" : n + 1}</span>
            {i.title}
          </button>
        ))}
        <span className={`end ${s.needed ? "" : "done"}`}>Ready to bill</span>
      </nav>

      <div className="section-label">Needed</div>
      <ol className="card flush setup-list">{required.map((i, n) => step(i, n + 1))}</ol>
      <div className="section-label">Good to have</div>
      <ol className="card flush setup-list">{extra.map((i, n) => step(i, n + 1))}</ol>
    </>
  );
}

const Go = ({ to, children }: { to: string; children: string }) => (
  <Link to={to} className="btn">
    {children}
  </Link>
);

type Field = [key: keyof Settings, label: string, placeholder: string, area?: boolean];
const FIRM: Field[] = [
  ["org_name", "Firm name", ""],
  ["signatory_name", "Who signs the bills (optional)", "Full name"],
  ["org_address", "Address", "As on your letterhead", true],
  ["org_mobile", "Mobile number", "10 digits"],
  ["org_mobile2", "Second mobile number (optional)", "10 digits"],
  ["org_email", "Firm email", "office@yourfirm.in"],
  ["org_state", "State with GST code (optional)", "GUJARAT(24)"],
  ["org_registration", "Registration line at the foot (optional)", "LLPIN: AAA-0000 | Registered with limited liability | Office: +91 …"],
];
const PAYMENT: Field[] = [["upi_id", "UPI ID", "yourfirm@bank"], ["bank_account_holder", "Account holder name", ""], ["bank_name", "Bank name", ""], ["bank_account_number", "Account number", ""], ["bank_ifsc", "IFSC code", "HDFC0001234"], ["bank_branch", "Branch", ""]];
const GST: Field[] = [["org_gstin", "Firm GSTIN", "15 characters"], ["org_state", "State with GST code", "GUJARAT(24)"]];

/** A few of the boxes from Settings, saved on their own. */
function SettingsFields({ fields, onSaved, setMark }: { fields: Field[]; onSaved: () => void; setMark: (v: number) => void }) {
  const [form, setForm] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<Settings>("/settings").then(setForm).catch((e: Error) => setError(e.message));
  }, []);
  if (!form) return error ? <Message kind="error">{error}</Message> : null;

  async function run(task: () => Promise<Settings | null>) {
    setBusy(true);
    setError("");
    try {
      const s = await task();
      if (s) {
        setForm(s);
        setMark((s as Settings & { mark_version: number }).mark_version);
        onSaved();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        {fields.map(([key, label, placeholder, area]) => (
          <div className="field" key={key} style={area ? { gridColumn: "1 / -1" } : undefined}>
            <label htmlFor={`s-${key}`}>{label}</label>
            {area ? (
              <textarea id={`s-${key}`} rows={3} maxLength={300} placeholder={placeholder} value={String(form[key] ?? "")} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
            ) : (
              <input id={`s-${key}`} maxLength={key === "org_registration" ? 200 : 150} placeholder={placeholder} value={String(form[key] ?? "")} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
            )}
          </div>
        ))}
      </div>
      <button type="button" className="primary" style={{ marginTop: "1rem" }} disabled={busy} onClick={() => run(() => api<Settings>("/settings", { method: "PUT", body: form }))}>
        {busy ? "Saving…" : "Save and continue"}
      </button>
    </>
  );
}

/** After a backup from another PC: the login password brings the key along. Only when that password is lost too is the rest needed. */
function LostKey({ onDone }: { onDone: () => void }) {
  const { logout } = useAuth();
  const [f, setF] = useState({ password: "", confirm: "" });
  const [error, setError] = useState("");
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <button type="button" className="primary" onClick={logout}>Log out now</button>
      <details style={{ marginTop: "1rem" }}>
        <summary>That password is lost, and so is the old PC</summary>
        <p className="small">Then these values can&apos;t be brought back. You can empty them and type them again; clients, bills and payroll stay. If the old PC still works, copy the folder <span className="path">keys</span> from its data folder to this one instead, and restart this PC.</p>
        <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
          <input type="password" aria-label="Your login password" placeholder="Your login password" autoComplete="current-password" style={{ maxWidth: "13rem" }} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <input aria-label="Type EMPTY to confirm" placeholder="Type EMPTY" style={{ maxWidth: "8rem" }} value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
          <button type="button" className="danger" disabled={!f.password || f.confirm !== "EMPTY"} onClick={() => void api("/data-key/new", { method: "POST", body: f }).then(onDone).catch((e: Error) => setError(e.message))}>Empty them</button>
        </div>
      </details>
    </>
  );
}

/** Chooses the second backup place: the drives and cloud folders found on this PC, or any folder typed in. */
function BackupPlace({ onSaved }: { onSaved: () => void }) {
  const [places, setPlaces] = useState<{ label: string; path: string }[]>([]);
  const [dir, setDir] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<BackupStatus>("/backup/status").then((b) => setDir(b.copyDir ?? "")).catch(() => {});
    api<{ items: { label: string; path: string }[] }>("/setup/places").then((r) => setPlaces(r.items)).catch(() => {});
  }, []);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("/backup/location", { method: "PUT", body: { copy_dir: dir } });
      const r = await api<{ result: { errors: string[] } }>("/backup/run", { method: "POST" });
      if (r.result.errors.length) throw new Error(r.result.errors.join(" "));
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <p>Plug in a pen drive that can stay in this computer, or use a OneDrive or Google Drive folder.</p>
      {places.length > 0 && (
        <div className="row" role="radiogroup" aria-label="Places found on this computer" style={{ marginBottom: "0.75rem" }}>
          {places.map((p) => (
            <button type="button" key={p.path} role="radio" aria-checked={dir === p.path} className={dir === p.path ? "primary" : ""} onClick={() => setDir(p.path)}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      <div className="field">
        <label htmlFor="s-backup">Folder on the computer this software is installed on</label>
        <input id="s-backup" maxLength={500} placeholder="e.g. E:\Billing backups" value={dir} onChange={(e) => setDir(e.target.value)} />
      </div>
      <button type="button" className="primary" style={{ marginTop: "1rem" }} disabled={busy || !dir.trim()} onClick={save}>
        {busy ? "Making the first copy…" : "Save and make the first copy"}
      </button>
    </>
  );
}
