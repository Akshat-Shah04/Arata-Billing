import { useEffect, useState } from "react";
import { api } from "../api";
import { formatDate, formatRupees, paiseToInput, rupeesToPaise, todayISO } from "../money";
import ClientPicker, { type Picked } from "./ClientPicker";
import Message from "./Message";
import Sheet from "./Sheet";

export interface RepeatItem { service_id: number | null; description: string; details: string | null; quantity: number; unit_price_paise: number; kind: "fee" | "reimbursement"; years_back: number }
export interface RepeatBill {
  id: number; client_id: number; client_name: string; client_title: string | null; client_deleted: boolean; /** The service's fee is another one now. */ other_fees?: { service_id: number; name: string; here_paise: number; now_paise: number }[]; items: RepeatItem[]; notes: string | null; every_months: number; next_on: string; ends_on: string | null;
  automatic: boolean; active: boolean; last_error: string | null; bills: number; last_bill_no: string | null; amount_paise: number; waiting: boolean; next_items: { description: string; fy_start: number | null }[];
}
export type RepeatStart = Partial<Omit<RepeatBill, "items">> & { items?: RepeatItem[] };
export const EVERY: Record<number, string> = { 1: "Every month", 3: "Every 3 months", 6: "Every 6 months", 12: "Every year" };

type Row = Omit<RepeatItem, "unit_price_paise"> & { key: number; price: string };
let key = 1;
const blank = (): Row => ({ key: key++, service_id: null, description: "", details: null, quantity: 1, kind: "fee", years_back: 0, price: "" });

/** Sets up a repeat bill, from an existing bill or from scratch, or changes one. */
export default function RepeatSheet({ open, start, onClose, onDone }: { open: boolean; start: RepeatStart; onClose: () => void; onDone: (r: RepeatBill) => void }) {
  const [client, setClient] = useState<Picked | null>(null);
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [every, setEvery] = useState(1);
  const [next, setNext] = useState(todayISO());
  const [ends, setEnds] = useState("");
  const [auto, setAuto] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setClient(start.client_id ? { id: start.client_id, name: start.client_name ?? "" } : null);
    setRows(start.items?.length ? start.items.map(({ unit_price_paise, ...i }) => ({ ...i, key: key++, price: paiseToInput(unit_price_paise) })) : [blank()]);
    setEvery(start.every_months ?? 1);
    setNext(start.next_on ?? todayISO());
    setEnds(start.ends_on ?? "");
    setAuto(start.automatic ?? false);
    setNotes(start.notes ?? "");
    setError("");
    // Only when it opens: typing must not be thrown away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const change = (k: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...p } : r)));
  const total = rows.reduce((t, r) => t + (rupeesToPaise(r.price) ?? 0) * r.quantity, 0);
  async function submit() {
    if (!client) return setError("Choose a client");
    if (rows.some((r) => !r.description.trim() || rupeesToPaise(r.price) === null)) return setError("Every item needs a name and an amount");
    setBusy(true);
    setError("");
    try {
      const body = {
        client_id: client.id, every_months: every, next_on: next, ends_on: ends || null, automatic: auto, notes, active: start.active ?? true,
        items: rows.map((r) => ({ service_id: r.service_id, description: r.description, details: r.details, quantity: r.quantity, kind: r.kind, years_back: r.years_back, unit_price_paise: rupeesToPaise(r.price)! })),
      };
      onDone(start.id ? await api<RepeatBill>(`/repeat-bills/${start.id}`, { method: "PUT", body }) : await api<RepeatBill>("/repeat-bills", { method: "POST", body }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} wide title={start.id ? "Change repeat bill" : "Repeat bill"} subtitle="The same bill, made again on its date." onClose={onClose} onSubmit={submit} submitLabel="Save" busy={busy}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field">
        <label htmlFor="rp-client">Client</label>
        <ClientPicker id="rp-client" value={client} onChange={setClient} />
      </div>
      <div className="grid" style={{ marginTop: "0.85rem" }}>
        <div className="field">
          <label htmlFor="rp-every">How often</label>
          <select id="rp-every" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
            {Object.entries(EVERY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rp-next">Next bill on</label>
          <input id="rp-next" type="date" value={next} onChange={(e) => setNext(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="rp-ends">Stop after (optional)</label>
          <input id="rp-ends" type="date" min={next} value={ends} onChange={(e) => setEnds(e.target.value)} />
        </div>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: "0.85rem 0 0" }}>
        <legend className="small" style={{ fontWeight: 600 }}>On that day</legend>
        <label className="check"><input type="radio" name="rp-auto" checked={!auto} onChange={() => setAuto(false)} /> Ask me first: it waits for my approval</label>
        <label className="check"><input type="radio" name="rp-auto" checked={auto} onChange={() => setAuto(true)} /> Make the bill by itself</label>
      </fieldset>
      <div className="section-label" style={{ marginTop: "1rem" }}>Items</div>
      {rows.map((r, n) => (
        <div key={r.key} className="repeat-row">
          <input aria-label={`Item ${n + 1}`} placeholder="e.g. Accounting for {month}" maxLength={300} value={r.description} onChange={(e) => change(r.key, { description: e.target.value })} />
          <select aria-label={`Year of item ${n + 1}`} value={r.years_back} disabled={r.kind === "reimbursement"} onChange={(e) => change(r.key, { years_back: Number(e.target.value) })}>
            <option value={0}>Year of the bill</option>
            <option value={1}>Year before</option>
          </select>
          <input aria-label={`Amount of item ${n + 1}`} placeholder="Amount (₹)" inputMode="decimal" maxLength={15} value={r.price} onChange={(e) => change(r.key, { price: e.target.value })} />
          <button type="button" className="link danger" disabled={rows.length === 1} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => setRows([...rows, blank()])}>Add item</button>
      <p className="hint">You can write {"{month}"}, {"{last month}"}, {"{fy}"} or {"{last fy}"} in an item; each bill puts in its own. Fees {formatRupees(total)} a time, first on {formatDate(next)}. GST is added if it is switched on in Settings that day.</p>
      <div className="field">
        <label htmlFor="rp-notes">Notes, printed on the bill (optional)</label>
        <textarea id="rp-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Sheet>
  );
}
