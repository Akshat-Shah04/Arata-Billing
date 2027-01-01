import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import RepeatSheet, { EVERY, type RepeatBill, type RepeatStart } from "../components/RepeatSheet";
import { useLoad } from "../hooks";
import { formatDate, formatRupees, rupees } from "../money";
import { named } from "../people";
import type { Bill } from "../types";

/** Bills that come back by themselves: what is waiting for approval, and every repeat that is set up. */
export default function RepeatBills() {
  const navigate = useNavigate();
  const list = useLoad(() => api<{ items: RepeatBill[] }>("/repeat-bills"), "repeats");
  const [start, setStart] = useState<RepeatStart | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(run: () => Promise<string>) {
    setBusy(true);
    setError("");
    try {
      setNotice(await run());
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const make = (r: RepeatBill) => act(async () => { const b = await api<Bill>(`/repeat-bills/${r.id}/make`, { method: "POST" }); return `Bill ${b.bill_no} made for ${r.client_name}.`; });
  const skip = (r: RepeatBill) => { if (window.confirm(`Leave out the bill of ${formatDate(r.next_on)} for ${r.client_name}?`)) void act(async () => { const n = await api<RepeatBill>(`/repeat-bills/${r.id}/skip`, { method: "POST" }); return `Left out. The next one is on ${formatDate(n.next_on)}.`; }); };
  const toggle = (r: RepeatBill) => act(async () => { await api(`/repeat-bills/${r.id}`, { method: "PUT", body: { ...r, active: !r.active } }); return r.active ? "Stopped. Bills already made are not touched." : "Started again."; });
  const items = list.data?.items ?? [];
  const waiting = items.filter((r) => r.waiting);
  /** The usual fee was changed under Services. The repeat bill keeps its own until someone decides. */
  const takeNew = (r: RepeatBill) => act(async () => { const now = new Map(r.other_fees!.map((f) => [f.service_id, f.now_paise])); await api(`/repeat-bills/${r.id}`, { method: "PUT", body: { ...r, items: r.items.map((i) => (i.service_id && i.kind !== "reimbursement" && now.has(i.service_id) ? { ...i, unit_price_paise: now.get(i.service_id) } : i)) } }); return "The next bill takes the new fee."; });
  const oldFee = (r: RepeatBill) => !!r.other_fees?.length && <div className="tiny tone-warn" style={{ marginTop: 3 }}>{r.other_fees.map((f) => `${f.name} is ${rupees(f.now_paise)} now, here ${rupees(f.here_paise)}`).join("; ")}. <button type="button" className="link tiny" style={{ padding: 0 }} disabled={busy} onClick={() => void takeNew(r)}>Use the new fee</button></div>;
  const lines = (r: RepeatBill) => r.next_items.map((i) => i.description).join(", ");
  return (
    <>
      <PageHeader title="Repeat bills" subtitle="Monthly or yearly fees that are billed again on their date. Bills made here carry a Repeat mark in every list.">
        <button className="primary" onClick={() => setStart({})}><Icon name="plus" />New repeat bill</button>
      </PageHeader>
      {(error || list.error) && <Message kind="error">{error || list.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      {waiting.length > 0 && (
        <>
          <div className="section-label">Waiting for your approval</div>
          <div className="card flush"><div className="table-wrap"><table><tbody>
            {waiting.map((r) => (
              <tr key={r.id} className="repeat-line">
                <td><strong>{named(r)}</strong><div className="muted tiny">{lines(r)}</div>{oldFee(r)}{r.last_error && <div className="tiny" style={{ color: "var(--danger)" }}>Could not be made by itself: {r.last_error}</div>}</td>
                <td className="nowrap">{formatDate(r.next_on)}</td>
                <td className="num"><strong>{formatRupees(r.amount_paise)}</strong></td>
                <td className="num nowrap">
                  <button onClick={() => setStart(r)}>Change</button>{" "}
                  <button onClick={() => skip(r)} disabled={busy}>Leave out</button>{" "}
                  <button className="primary" onClick={() => make(r)} disabled={busy}>Make the bill</button>
                </td>
              </tr>
            ))}
          </tbody></table></div></div>
        </>
      )}
      <div className="section-label">All repeat bills</div>
      <div className="card flush"><div className="table-wrap"><table>
        <thead><tr><th>Client</th><th>How often</th><th>Next bill</th><th className="num">Fees</th><th>Made so far</th><th /></tr></thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} className={r.active ? "" : "dim"}>
              <td><strong style={{ fontWeight: 600 }}>{named(r)}</strong><div className="muted tiny">{lines(r)}</div>{oldFee(r)}</td>
              <td>{EVERY[r.every_months]}<div className="muted tiny">{r.automatic ? "Made by itself" : "Asks you first"}</div></td>
              <td className="nowrap">{r.active ? formatDate(r.next_on) : "Stopped"}{r.ends_on && <div className="muted tiny">until {formatDate(r.ends_on)}</div>}</td>
              <td className="num">{formatRupees(r.amount_paise)}</td>
              <td>{r.bills}{r.last_bill_no && <div className="muted tiny">last {r.last_bill_no}</div>}</td>
              <td className="num nowrap"><button className="link" onClick={() => setStart(r)}>Change</button> <button className={`link${r.active ? " danger" : ""}`} disabled={busy} onClick={() => toggle(r)}>{r.active ? "Stop" : "Start again"}</button></td>
            </tr>
          ))}
          {list.data && !items.length && <tr><td colSpan={6} className="empty-cell"><div className="empty"><strong>No repeat bills yet</strong>Press New repeat bill, or open any <Link to="/bills">bill</Link> and press Repeat this bill.</div></td></tr>}
        </tbody>
      </table></div></div>
      <RepeatSheet open={start !== null} start={start ?? {}} onClose={() => setStart(null)} onDone={(r) => { setStart(null); setNotice(`Saved. Next bill for ${r.client_name} on ${formatDate(r.next_on)}.`); list.reload(); navigate("/repeat-bills", { replace: true }); }} />
    </>
  );
}
