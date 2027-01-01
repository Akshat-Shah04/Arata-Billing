import { useEffect, useState } from "react";
import { apiUpload, downloadFile, qs } from "../api";
import { formatRupees } from "../money";
import { phoneText } from "../people";
import Icon from "./Icon";
import Message from "./Message";
import { Sign, type Tone } from "./Rows";
import Sheet from "./Sheet";

type State = "new" | "opening" | "fill" | "same" | "wrong";
interface Row { row: number; name: string; phone: string | null; group: string | null; opening_paise: number; state: State; message: string; can_tick: boolean; data: { title: string | null; pan: string | null; owners: { name: string }[] } | null }
interface Plan { sheet: string; rows: Row[]; ignored: string[]; never_read: string[]; columns: { i: number; title: string; sample: string[]; private: boolean }[]; map: Record<string, number>; fields: Record<string, string>; counts: Record<State, number>; opening_paise: number; saved: boolean }
const LOOK: Record<State, { tone: Tone; word: string }> = { new: { tone: "ok", word: "New" }, opening: { tone: "ok", word: "Balance added" }, fill: { tone: "info", word: "Filled in" }, same: { tone: "neutral", word: "Already here" }, wrong: { tone: "warn", word: "Look at it" } };
const ORDER: State[] = ["wrong", "new", "opening", "fill", "same"];

/**
 * Clients from the office's own list, whatever it is called and whatever its headings are. First the file is read and every row
 * is shown with what it would do; nothing is saved until the button is pressed.
 */
export default function ImportSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [file, setFile] = useState<{ name: string; data: Blob } | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [map, setMap] = useState<Record<string, number>>({});
  const [yes, setYes] = useState<number[]>([]);
  const [show, setShow] = useState<State | null>(null);
  const [columns, setColumns] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setFile(null); setPlan(null); setMap({}); setYes([]); setShow(null); setColumns(false); setError(""); } }, [open]);
  async function send(data: Blob, save: boolean, m = map, y = yes) {
    setBusy(true);
    setError("");
    try {
      const p = await apiUpload<Plan>(`/clients/import${qs({ save: save || undefined, map: Object.keys(m).length ? JSON.stringify(m) : undefined, yes: y.join(",") })}`, data);
      if (!save) { setPlan(p); return; }
      const c = p.counts;
      onDone([`${c.new} ${c.new === 1 ? "client" : "clients"} added`, c.fill + c.opening > 0 && `${c.fill + c.opening} filled in`, p.opening_paise > 0 && `opening balances of ${formatRupees(p.opening_paise)}`, c.wrong > 0 && `${c.wrong} left out to look at`].filter(Boolean).join(", ") + ".");
    } catch (e) {
      setError((e as Error).message);
      if (!save && !plan) setFile(null);
    } finally { setBusy(false); }
  }
  async function take(f: File | undefined) {
    if (!f) return;
    // Read at once: a file that is changed in Excel afterwards can't be read again by the browser.
    const data = new Blob([await f.arrayBuffer()], { type: "application/octet-stream" });
    setFile({ name: f.name, data }); setPlan(null); setMap({}); setYes([]); setShow(null);
    void send(data, false, {}, []);
  }
  const n = plan ? plan.counts.new + plan.counts.opening + plan.counts.fill : 0;
  const rows = plan?.rows.filter((r) => !show || r.state === show).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.row - b.row) ?? [];
  const tick = (row: number) => { const y = yes.includes(row) ? yes.filter((x) => x !== row) : [...yes, row]; setYes(y); void send(file!.data, false, map, y); };
  const column = (key: string, i: number) => { const m = { ...map, [key]: i }; setMap(m); void send(file!.data, false, m, yes); };
  return (
    <Sheet open={open} wide title="Upload a client file" subtitle={plan ? `${file?.name}${plan.sheet ? `, sheet “${plan.sheet}”` : ""}. Nothing is saved yet.` : "The list you already have: Excel or CSV, any name, any headings. Names, mobiles, PAN and the rest are found by themselves."} onClose={onClose} busy={busy}
      onSubmit={plan ? () => file && void send(file.data, true) : undefined} submitLabel={n ? `Save ${n} ${n === 1 ? "client" : "clients"}` : "Save"} submitDisabled={!n}>
      {error && <Message kind="error">{error}</Message>}
      {!plan && (
        <>
          <div className={`drop-zone${over ? " over" : ""}${busy ? " busy" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
            <Icon name="save" />
            <strong>{busy ? `Reading ${file?.name ?? "the file"}` : "Drop the file here, or press to choose it"}</strong>
            <span className="muted">Excel (.xlsx) or CSV. Aadhaar numbers, passwords and bank details in it are never read.</span>
            {!busy && <input type="file" aria-label="Choose the client file" accept=".xlsx,.xlsm,.csv,.txt,.tsv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void take(f); }} />}
          </div>
          <p className="muted small" style={{ marginTop: "0.9rem" }}>No list yet? <button type="button" className="link" onClick={() => downloadFile("/clients/import/sheet.xlsx", "Clients to import.xlsx").catch((e: Error) => setError(e.message))}>Get an empty Excel sheet</button> with a column for what each client still owes.</p>
        </>
      )}
      {plan && (
        <>
          <div className="row" role="group" aria-label="Show" style={{ marginBottom: "0.8rem" }}>
            {ORDER.filter((s) => plan.counts[s]).map((s) => <button type="button" key={s} className="small-btn" aria-pressed={show === s} style={show === s ? { background: "var(--select)" } : undefined} onClick={() => setShow(show === s ? null : s)}><span className={`tone-${LOOK[s].tone}`} style={{ display: "contents" }}><Sign tone={LOOK[s].tone} /></span>{plan.counts[s]} {LOOK[s].word.toLowerCase()}</button>)}
            <span className="spacer" />
            <button type="button" className="link" aria-expanded={columns} onClick={() => setColumns(!columns)}>{columns ? "Hide the columns" : "Which column is what"}</button>
          </div>
          {plan.opening_paise > 0 && <p className="small">Opening balances: <strong>{formatRupees(plan.opening_paise)}</strong></p>}
          {columns && (
            <div className="grid" style={{ marginBottom: "1rem", padding: "0.9rem 1rem", borderRadius: 16, background: "var(--fill-3)" }}>
              {["name", "phone", "pan", "gstin", "email", "group", "file_no", "address", "city", "title", "kind"].map((k) => (
                <div className="field" key={k}><label htmlFor={`m-${k}`}>{plan.fields[k]}</label>
                  <select id={`m-${k}`} disabled={busy} value={plan.map[k] ?? -1} onChange={(e) => column(k, Number(e.target.value))}><option value={-1}>Not in the file</option>{plan.columns.filter((c) => !c.private).map((c) => <option key={c.i} value={c.i}>{c.title}{c.sample[0] ? ` (${c.sample[0].slice(0, 24)})` : ""}</option>)}</select></div>
              ))}
            </div>
          )}
          <ul className="list">
            {rows.slice(0, 200).map((r) => (
              <li key={r.row} style={{ alignItems: "center" }}>
                <div className="grow"><div className="title">{[r.data?.title, r.name || "No name"].filter(Boolean).join(" ")}</div><div className="meta">{[`Row ${r.row}`, r.data?.owners[0]?.name, r.group].filter(Boolean).join(", ")}{r.message && r.state !== "new" ? `. ${r.message}` : r.message.startsWith("New client.") || r.message.startsWith("New client,") ? `. ${r.message.replace(/^New client[.,] ?/, "")}` : ""}</div></div>
                <span className="muted nowrap small">{phoneText(r.phone)}</span>
                {r.can_tick || yes.includes(r.row) ? <label className="check"><input type="checkbox" disabled={busy} checked={yes.includes(r.row)} onChange={() => tick(r.row)} /> Add</label> : <span className={`badge ${LOOK[r.state].tone}`}>{LOOK[r.state].word}</span>}
              </li>
            ))}
          </ul>
          {rows.length > 200 && <p className="muted small">And {rows.length - 200} more rows like these.</p>}
          {plan.never_read.length > 0 && <p className="muted small" style={{ marginTop: "0.8rem" }}>Left out on purpose, not even looked at: {plan.never_read.join(", ")}.</p>}
          {plan.ignored.length > 0 && <p className="muted small">Not needed: {plan.ignored.join(", ")}.</p>}
          <button type="button" className="link" style={{ paddingLeft: 0 }} onClick={() => { setPlan(null); setFile(null); }}>Choose another file</button>
        </>
      )}
    </Sheet>
  );
}
