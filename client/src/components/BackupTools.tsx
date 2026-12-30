import { useState } from "react";
import { api, apiUpload, setToken } from "../api";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import type { BackupStatus } from "../types";
import Message from "./Message";
import Sheet from "./Sheet";

interface BackupFile { place: "pc" | "second"; name: string; at: string; size: number; locked: boolean; why: "daily" | "before-update" | "before-restore" | "added" }
interface Contents { clients: number; bills: number; payments: number; last_bill_no: string | null; last_bill_on: string | null }
const WHY = { daily: "Backup", "before-update": "Before an update", "before-restore": "Before a restore", added: "Brought from elsewhere" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");

/** Settings, Backups: the password on backup files, and putting a backup back. */
export default function BackupTools({ status, onStatus }: { status: BackupStatus; onStatus: (b: BackupStatus) => void }) {
  const [lock, setLock] = useState<"set" | "off" | null>(null);
  const [f, setF] = useState({ a: "", b: "", login: "" });
  const [open, setOpen] = useState(false);
  const files = useLoad(() => (open ? api<{ items: BackupFile[] }>("/backup/files") : Promise.resolve({ items: [] })), `files|${open}`);
  const [chosen, setChosen] = useState<BackupFile | null>(null);
  const [key, setKey] = useState("");
  const [holds, setHolds] = useState<Contents | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await task(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const saveLock = () => run(async () => {
    if (lock === "set") {
      if (f.a !== f.b) throw new Error("The two passwords are not the same");
      const r = await api<{ locked_now: number; status: BackupStatus }>("/backup/password", { method: "PUT", body: { new_password: f.a, password: f.login } });
      onStatus(r.status);
      setNotice(`Backups are now locked with your password${r.locked_now ? `, including ${r.locked_now} made before` : ""}. Write the password down and keep it away from this PC.`);
    } else {
      onStatus((await api<{ status: BackupStatus }>("/backup/password/off", { method: "POST", body: { password: f.login } })).status);
      setNotice("New backups are no longer locked. Those already locked still need their password.");
    }
    setLock(null);
  });
  const pick = (b: BackupFile | null) => { setChosen(b); setKey(""); setHolds(null); setError(""); setF({ a: "", b: "", login: "" }); };
  const ref = { place: chosen?.place, name: chosen?.name, backup_password: key || null };
  const look = () => run(async () => setHolds(await api<Contents>("/backup/check", { method: "POST", body: ref })));
  const restore = () => run(async () => {
    await api("/backup/restore", { method: "POST", body: { ...ref, password: f.login } });
    window.alert("The backup is back in place. The page now opens afresh. Log in with the password that was in use when the backup was made.");
    setToken(null); // logging in brings the key for PAN and account numbers along when the backup is from another PC
    location.href = "/";
  });
  return (
    <>
      <div className="section-label" style={{ marginTop: "1.2rem", paddingLeft: 0 }}>Password on backups</div>
      {notice && <Message kind="notice">{notice}</Message>}
      <p className="small">{status.locked ? "On. Every backup file is locked, on this PC and in the second place. Without the password it can't be opened by anyone." : "Off. Anyone who gets a backup file, for example from a lost USB drive, can read all of your clients' details."}</p>
      <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="button" className={status.locked ? "" : "primary"} onClick={() => { setError(""); setNotice(""); setF({ a: "", b: "", login: "" }); setLock("set"); }}>{status.locked ? "Change the password" : "Set a password"}</button>
        {status.locked && <button type="button" onClick={() => { setError(""); setNotice(""); setF({ a: "", b: "", login: "" }); setLock("off"); }}>Turn it off</button>}
        <button type="button" onClick={() => { pick(null); setOpen(true); }}>Put a backup back…</button>
      </div>
      {status.locked && status.copyDir && <p className="hint">While the password is on, the client folders are not copied to the second place, because their PDFs can be read by anyone. If a “Client Files” folder from before is still there, delete it yourself.</p>}

      <Sheet open={lock !== null} title={lock === "set" ? (status.locked ? "Change the backup password" : "Lock backups with a password") : "Turn the backup password off"} subtitle={lock === "set" ? "The software does not keep this password and can't show it to you later." : undefined} onClose={() => setLock(null)} onSubmit={saveLock} submitLabel={lock === "set" ? "Set the password" : "Turn off"} tone={lock === "off" ? "danger" : "default"} busy={busy} submitDisabled={!f.login || (lock === "set" && (f.a.length < 10 || !f.b))}>
        {error && <Message kind="error">{error}</Message>}
        {lock === "set" && (
          <>
            <Message kind="warn"><strong>If this password is lost, the locked backups can&apos;t be opened, not even by the maker of the software.</strong> Write it on paper and keep it in a safe place outside the office.</Message>
            <div className="grid two">
              <div className="field"><label htmlFor="bk-a">Backup password</label><input id="bk-a" type="password" autoComplete="new-password" value={f.a} onChange={(e) => setF({ ...f, a: e.target.value })} /><div className="hint">At least 10 characters. A few words together are easy to remember and hard to guess.</div></div>
              <div className="field"><label htmlFor="bk-b">The same again</label><input id="bk-b" type="password" autoComplete="new-password" value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} /></div>
            </div>
            {status.locked && <p className="hint">Backups made until now still open with the old password. Keep it for as long as you keep them.</p>}
          </>
        )}
        <div className="field" style={{ marginTop: "0.8rem" }}><label htmlFor="bk-l">Your login password</label><input id="bk-l" type="password" autoComplete="current-password" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} /></div>
      </Sheet>

      <Sheet open={open} wide title="Put a backup back" subtitle={chosen ? `${WHY[chosen.why]} of ${when(chosen.at)}` : "Choose the day you want to go back to."} onClose={() => (chosen ? pick(null) : setOpen(false))} busy={busy}
        onSubmit={chosen ? (holds ? restore : look) : undefined} tone={holds ? "danger" : "default"} submitLabel={holds ? "Replace the present data" : "Look inside"} submitDisabled={(chosen?.locked && !key) || (!!holds && !f.login)}>
        {error && <Message kind="error">{error}</Message>}
        {!chosen && (
          <>
            <label className="btn" style={{ marginBottom: "0.7rem" }}>Use a file from another PC or USB drive<input type="file" accept=".gz,.locked" style={{ display: "none" }} onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ""; if (x) void run(async () => { pick(await apiUpload<BackupFile>("/backup/upload", new Blob([x], { type: "application/octet-stream" }))); }); }} /></label>
            <table>
              <thead><tr><th>Made</th><th>Why</th><th>Where</th><th className="num">Size</th><th /></tr></thead>
              <tbody>
                {files.data?.items.map((b) => <tr key={b.place + b.name}><td className="nowrap">{when(b.at)}</td><td>{WHY[b.why]}{b.locked && <span className="badge neutral" style={{ marginLeft: 6 }}>Locked</span>}</td><td>{b.place === "pc" ? "This PC" : "Second place"}</td><td className="num">{(b.size / 1048576).toFixed(1)} MB</td><td className="right"><button type="button" onClick={() => pick(b)}>Choose</button></td></tr>)}
                {files.data && !files.data.items.length && <tr><td colSpan={5} className="empty-cell">No backups found.</td></tr>}
              </tbody>
            </table>
          </>
        )}
        {chosen?.locked && !holds && <div className="field"><label htmlFor="bk-k">Backup password</label><input id="bk-k" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /><div className="hint">The one that was set when this backup was made.</div></div>}
        {chosen && !chosen.locked && !holds && <p>Press Look inside to see what it holds. Nothing changes yet.</p>}
        {holds && (
          <>
            <dl className="facts"><dt>Clients</dt><dd>{holds.clients}</dd><dt>Bills</dt><dd>{holds.bills}{holds.last_bill_no && `, the last one ${holds.last_bill_no}${holds.last_bill_on ? ` of ${formatDate(holds.last_bill_on)}` : ""}`}</dd><dt>Payments</dt><dd>{holds.payments}</dd></dl>
            <Message kind="warn">Everything entered after {when(chosen!.at)} goes out of use: bills, payments, payroll. The present data is saved first as “Before a restore”, so you can come back to it.</Message>
            <div className="field"><label htmlFor="bk-r">Your login password</label><input id="bk-r" type="password" autoComplete="current-password" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} /></div>
          </>
        )}
      </Sheet>
    </>
  );
}
