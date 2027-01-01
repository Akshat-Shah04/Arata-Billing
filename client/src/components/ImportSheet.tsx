import { useEffect, useState } from "react";
import { apiUpload, downloadFile } from "../api";
import { formatRupees } from "../money";
import Icon from "./Icon";
import Message from "./Message";
import Sheet from "./Sheet";

interface Row { row: number; name: string; phone: string | null; group: string | null; opening_paise: number; state: "new" | "opening" | "same" | "wrong"; message: string }
interface Plan { rows: Row[]; ignored: string[]; counts: Record<Row["state"], number>; opening_paise: number; saved: boolean }
const TONE = { new: "ok", opening: "ok", same: "neutral", wrong: "danger" };
const WORD = { new: "New", opening: "Balance", same: "No change", wrong: "Correct this" };

/** Clients and opening balances from Excel: get the sheet, fill it, choose it, look at what each row will do, then import. */
export default function ImportSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setFile(null); setPlan(null); setError(""); } }, [open]);
  async function send(f: File, save: boolean) {
    setBusy(true);
    setError("");
    try {
      const p = await apiUpload<Plan>(`/clients/import${save ? "?save=true" : ""}`, new Blob([await f.arrayBuffer()], { type: "application/octet-stream" }));
      if (save) onDone(`${p.counts.new} ${p.counts.new === 1 ? "client" : "clients"} added${p.opening_paise ? `, with opening balances of ${formatRupees(p.opening_paise)}` : ""}.`);
      else setPlan(p);
    } catch (e) {
      setError((e as Error).message);
      if (!save) setPlan(null);
    } finally {
      setBusy(false);
    }
  }
  const todo = plan ? plan.counts.new + plan.counts.opening : 0;
  return (
    <Sheet open={open} wide title="Import clients from Excel" subtitle="With what each one still owes you, if anything. Nothing is saved until you press Import." onClose={onClose} busy={busy}
      onSubmit={() => file && void send(file, true)} submitLabel={todo ? `Import ${todo} ${todo === 1 ? "row" : "rows"}` : "Import"} submitDisabled={!plan || !!plan.counts.wrong || !todo}>
      {error && <Message kind="error">{error}</Message>}
      <div className="row" style={{ flexWrap: "wrap", gap: "0.6rem" }}>
        <button type="button" onClick={() => downloadFile("/clients/import/sheet.xlsx", "Clients to import.xlsx").catch((e: Error) => setError(e.message))}><Icon name="download" />1. Get the Excel sheet</button>
        <label className="btn primary">
          2. Choose the filled sheet
          <input type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setFile(f); void send(f, false); } }} />
        </label>
        {file && <span className="muted small">{file.name}</span>}
      </div>
      {!plan && <p className="hint">Only the name is needed. A sheet of your own also works if its headings are like Name, Mobile, PAN, Opening balance.</p>}
      {plan && (
        <>
          <p style={{ margin: "0.9rem 0 0.4rem" }}>
            <strong>{plan.counts.new} new</strong>{plan.counts.opening > 0 && `, ${plan.counts.opening} already here with a balance to add`}{plan.counts.same > 0 && `, ${plan.counts.same} already here`}
            {plan.counts.wrong > 0 && <strong style={{ color: "var(--danger)" }}>, {plan.counts.wrong} to correct</strong>}. Opening balances {formatRupees(plan.opening_paise)}.
          </p>
          {plan.counts.wrong > 0 && <Message kind="error">Correct the rows marked in red in your Excel file, save it, and choose it again.</Message>}
          {plan.ignored.length > 0 && <Message kind="info">These columns are not used: {plan.ignored.join(", ")}.</Message>}
          <div className="table-wrap" style={{ maxHeight: "22rem", overflow: "auto" }}>
            <table>
              <thead><tr><th>Row</th><th>Client</th><th>Mobile</th><th className="num">Opening balance</th><th>What happens</th></tr></thead>
              <tbody>
                {[...plan.rows].sort((a, b) => Number(b.state === "wrong") - Number(a.state === "wrong") || a.row - b.row).map((r) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td>{r.name || <span className="muted">no name</span>}{r.group && <div className="muted tiny">{r.group}</div>}</td>
                    <td className="nowrap">{r.phone}</td>
                    <td className="num">{r.opening_paise ? formatRupees(r.opening_paise) : "–"}</td>
                    <td><span className={`badge ${TONE[r.state]}`}>{WORD[r.state]}</span><div className="tiny" style={{ color: r.state === "wrong" ? "var(--danger)" : "var(--muted)" }}>{r.message}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Sheet>
  );
}
