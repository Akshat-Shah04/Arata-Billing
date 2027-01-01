import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import ClientPicker, { type Picked } from "../components/ClientPicker";
import Icon from "../components/Icon";
import Message from "../components/Message";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import PageHeader from "../components/PageHeader";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { named } from "../people";
import { formatDate, formatRupees, rupeesToPaise, todayISO } from "../money";
import type { PaymentMethod } from "../types";
import { METHODS } from "./BillView";

interface Advance { id: number; adv_no: string; client_id: number; client_name: string; client_title?: string | null; amount_paise: number; received_on: string; method: PaymentMethod; reference: string | null; notes: string | null; voided_at: string | null; void_reason: string | null; used_paise: number; left_paise: number; bills: string | null }

/** Money received before there is a bill. It is used from the bill's own page. */
export default function Advances() {
  const list = useLoad(() => api<{ items: Advance[] }>("/advances"), "advances");
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState<Picked | null>(null);
  const [form, setForm] = useState({ amount: "", on: todayISO(), method: "upi" as PaymentMethod, reference: "", notes: "" });
  const [voiding, setVoiding] = useState<Advance | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof form>) => setForm({ ...form, ...p });
  async function run(task: () => Promise<string>) {
    setBusy(true);
    setError("");
    try {
      setNotice(await task());
      setOpen(false);
      setVoiding(null);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function submit() {
    const paise = rupeesToPaise(form.amount);
    if (!client) return setError("Choose a client");
    if (!paise) return setError("Enter the amount received");
    void run(async () => {
      const a = await api<Advance>("/advances", { method: "POST", body: { client_id: client.id, amount_paise: paise, received_on: form.on, method: form.method, reference: form.reference, notes: form.notes } });
      return `${a.adv_no}: ${formatRupees(a.amount_paise)} from ${a.client_name} saved. Open their bill to use it.`;
    });
  }
  const items = list.data?.items ?? [];
  const [page, setPage] = useState(1);
  const [size, setSize] = usePageSize();
  const shown = usePaged(items, page, size);
  const holders = new Set(items.filter((a) => a.left_paise > 0).map((a) => a.client_id)).size;
  const left = items.reduce((t, a) => t + a.left_paise, 0);
  return (
    <>
      <PageHeader title="Advances" subtitle="Money received before a bill is made, such as a retainer. Use it from the bill's page when the bill is ready.">
        <button className="primary" onClick={() => { setClient(null); setForm({ amount: "", on: todayISO(), method: "upi", reference: "", notes: "" }); setError(""); setOpen(true); }}><Icon name="plus" />Record an advance</button>
      </PageHeader>
      {(list.error || (error && !open && !voiding)) && <Message kind="error">{list.error || error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="tiles"><div className="tile"><div className="tile-label">Not used yet</div><div className="tile-value">{formatRupees(left)}</div><div className="tile-sub">Held for {holders} {holders === 1 ? "client" : "clients"}. Not counted as fees.</div></div></div>
      <div className="card flush"><div className="table-wrap"><table>
        <thead><tr><th>Advance</th><th>Client</th><th>How paid</th><th className="num">Received</th><th className="num">Used</th><th className="num">Left</th><th /></tr></thead>
        <tbody>
          {shown.map((a) => (
            <tr key={a.id} className={a.voided_at ? "dim" : ""}>
              <td className="nowrap"><strong style={{ fontWeight: 600 }}>{a.adv_no}</strong><div className="muted tiny">{formatDate(a.received_on)}</div></td>
              <td><Link to={`/clients/${a.client_id}`}>{named(a)}</Link>{a.notes && <div className="muted tiny">{a.notes}</div>}{a.voided_at && <div className="muted tiny">Voided: {a.void_reason}</div>}</td>
              <td>{METHODS.find(([v]) => v === a.method)?.[1].replace(/ \(.*\)$/, "")}{a.reference && <div className="muted tiny">{a.reference}</div>}</td>
              <td className="num">{formatRupees(a.amount_paise)}</td>
              <td className="num">{a.used_paise ? formatRupees(a.used_paise) : "–"}{a.bills && <div className="muted tiny">bill {a.bills}</div>}</td>
              <td className="num"><strong>{a.voided_at ? "–" : formatRupees(a.left_paise)}</strong></td>
              <td className="num nowrap">
                {a.left_paise > 0 && <Link to={`/bills?client_id=${a.client_id}&status=outstanding`}>Their unpaid bills</Link>}{" "}
                {!a.voided_at && a.used_paise === 0 && <button className="link danger" onClick={() => { setReason(""); setError(""); setVoiding(a); }}>Void…</button>}
              </td>
            </tr>
          ))}
          {list.data && !items.length && <tr><td colSpan={7} className="empty-cell">No advances recorded.</td></tr>}
        </tbody>
      </table></div><Pager page={page} limit={size} total={items.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} /></div>
      <Sheet open={open} title="Record an advance" subtitle="It gets its own number and stays in the client's account until you use it." onClose={() => setOpen(false)} onSubmit={submit} submitLabel="Save" busy={busy}>
        {error && <Message kind="error">{error}</Message>}
        <div className="field"><label htmlFor="ad-client">Client</label><ClientPicker id="ad-client" value={client} onChange={setClient} /></div>
        <div className="grid two" style={{ marginTop: "0.85rem" }}>
          <div className="field"><label htmlFor="ad-amount">Amount received (₹)</label><input id="ad-amount" inputMode="decimal" maxLength={15} value={form.amount} onChange={(e) => set({ amount: e.target.value })} /></div>
          <div className="field"><label htmlFor="ad-on">Date received</label><input id="ad-on" type="date" max={todayISO()} value={form.on} onChange={(e) => set({ on: e.target.value })} /></div>
          <div className="field"><label htmlFor="ad-method">How it was paid</label><select id="ad-method" value={form.method} onChange={(e) => set({ method: e.target.value as PaymentMethod })}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="field"><label htmlFor="ad-ref">Reference (optional)</label><input id="ad-ref" maxLength={100} value={form.reference} onChange={(e) => set({ reference: e.target.value })} /></div>
        </div>
        <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="ad-notes">What it is for (optional)</label><input id="ad-notes" maxLength={300} placeholder="e.g. Retainer for FY 2026-27" value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
      </Sheet>
      <Sheet open={voiding !== null} title={`Void ${voiding?.adv_no ?? ""}`} subtitle="For an entry made by mistake. It is kept, crossed out, with your reason." tone="danger" onClose={() => setVoiding(null)} busy={busy} submitLabel="Void"
        onSubmit={() => void run(async () => { await api(`/advances/${voiding!.id}/void`, { method: "POST", body: { reason } }); return `${voiding!.adv_no} voided.`; })}>
        {error && <Message kind="error">{error}</Message>}
        <div className="field"><label htmlFor="ad-reason">Reason</label><input id="ad-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      </Sheet>
    </>
  );
}
