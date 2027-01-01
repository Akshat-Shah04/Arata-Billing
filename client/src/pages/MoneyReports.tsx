import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { api, downloadFile } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import RepeatTag from "../components/RepeatTag";
import { useLoad } from "../hooks";
import { formatDate, formatRupees, fyLabel, fyStartOf, todayISO } from "../money";

/** The reports, side by side under Reports. */
export function ReportTabs() {
  return (
    <nav className="report-tabs" aria-label="Reports">
      <NavLink to="/reports" end>Fees</NavLink>
      <NavLink to="/reports/ages">Dues by age</NavLink>
      <NavLink to="/reports/tds">TDS by clients</NavLink>
      <NavLink to="/reports/tally">Export to Tally</NavLink>
    </nav>
  );
}

function useDownload() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const get = async (path: string, name: string) => {
    setBusy(true);
    setError("");
    try { await downloadFile(path, name); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { error, busy, get };
}

interface Age { client_id: number; client_name: string; client_phone: string | null; bills: number; oldest_days: number; repeat: boolean; not_due: number; d30: number; d60: number; d90: number; older: number; total: number; advance: number }
const COLS: [keyof Age & ("not_due" | "d30" | "d60" | "d90" | "older"), string][] = [["not_due", "Not due yet"], ["d30", "1 to 30 days"], ["d60", "31 to 60"], ["d90", "61 to 90"], ["older", "Over 90"]];

export function AgesReport() {
  const r = useLoad(() => api<{ on: string; items: Age[]; totals: Record<string, number> }>("/ages"), "ages");
  const dl = useDownload();
  const d = r.data;
  return (
    <>
      <PageHeader title="Dues by age" subtitle={`Who owes what, and for how many days past the due date${d ? `, as on ${formatDate(d.on)}` : ""}.`}>
        <button className="primary" disabled={dl.busy || !d} onClick={() => dl.get("/ages.xlsx", "Dues by age.xlsx")}><Icon name="download" />Excel</button>
      </PageHeader>
      <ReportTabs />
      {(r.error || dl.error) && <Message kind="error">{r.error || dl.error}</Message>}
      {d && (
        <>
          <div className="tiles">{COLS.map(([k, label]) => <div key={k} className={`tile${k === "older" && d.totals[k] ? " alert" : ""}`}><div className="tile-label">{label}</div><div className="tile-value">{formatRupees(d.totals[k])}</div><div className="tile-sub">{d.totals.total ? Math.round((d.totals[k] / d.totals.total) * 100) : 0}% of all dues</div></div>)}</div>
          <div className="card flush"><div className="table-wrap"><table>
            <thead><tr><th>Client</th>{COLS.map(([k, l]) => <th key={k} className="num">{l}</th>)}<th className="num">Total</th></tr></thead>
            <tbody>
              {d.items.map((c) => (
                <tr key={c.client_id}>
                  <td><Link to={`/bills?client_id=${c.client_id}&status=outstanding`}>{c.client_name}</Link> <RepeatTag on={c.repeat} /><div className="muted tiny">{c.bills} {c.bills === 1 ? "bill" : "bills"}{c.oldest_days ? `, oldest ${c.oldest_days} days late` : ""}{c.advance ? `, unused advance ${formatRupees(c.advance)}` : ""}</div></td>
                  {COLS.map(([k]) => <td key={k} className="num" style={k === "older" && c[k] ? { color: "var(--danger)", fontWeight: 600 } : undefined}>{c[k] ? formatRupees(c[k]) : "–"}</td>)}
                  <td className="num"><strong>{formatRupees(c.total)}</strong></td>
                </tr>
              ))}
              {d.items.length > 0 && <tr><td><strong>Total</strong></td>{COLS.map(([k]) => <td key={k} className="num"><strong>{formatRupees(d.totals[k])}</strong></td>)}<td className="num"><strong>{formatRupees(d.totals.total)}</strong></td></tr>}
              {!d.items.length && <tr><td colSpan={7} className="empty-cell">Nothing is due.</td></tr>}
            </tbody>
          </table></div></div>
        </>
      )}
    </>
  );
}

interface Tds { id: number; receipt_no: string; on: string; amount_paise: number; seen_on: string | null; bill_id: number; bill_no: string; fees_paise: number; client_id: number; client_name: string; client_pan: string | null }
export function TdsReport() {
  const now = fyStartOf(todayISO())!;
  const [fy, setFy] = useState(now);
  const r = useLoad(() => api<{ items: Tds[]; total_paise: number; seen_paise: number }>(`/tds?fy=${fy}`), String(fy));
  const dl = useDownload();
  const [error, setError] = useState("");
  const d = r.data;
  const mark = (t: Tds) => api(`/tds/${t.id}/seen`, { method: "PUT", body: { seen: !t.seen_on } }).then(r.reload).catch((e: Error) => setError(e.message));
  return (
    <>
      <PageHeader title="TDS deducted by clients" subtitle="Tax your clients kept back from your fees. Tick each one when you find it in Form 26AS.">
        <select aria-label="Financial year" value={fy} onChange={(e) => setFy(Number(e.target.value))}>{[0, 1, 2, 3, 4].map((n) => <option key={n} value={now - n}>FY {fyLabel(now - n)}</option>)}</select>
        <button className="primary" disabled={dl.busy || !d} onClick={() => dl.get(`/tds.xlsx?fy=${fy}`, `TDS by clients FY ${fyLabel(fy)}.xlsx`)}><Icon name="download" />Excel</button>
      </PageHeader>
      <ReportTabs />
      {(r.error || dl.error || error) && <Message kind="error">{r.error || dl.error || error}</Message>}
      {d && (
        <>
          <div className="tiles">
            <div className="tile"><div className="tile-label">TDS in FY {fyLabel(fy)}</div><div className="tile-value">{formatRupees(d.total_paise)}</div></div>
            <div className="tile"><div className="tile-label">Found in 26AS</div><div className="tile-value">{formatRupees(d.seen_paise)}</div></div>
            <div className={`tile${d.total_paise > d.seen_paise ? " alert" : ""}`}><div className="tile-label">Not found yet</div><div className="tile-value">{formatRupees(d.total_paise - d.seen_paise)}</div><div className="tile-sub">Ask these clients for Form 16A</div></div>
          </div>
          <div className="card flush"><div className="table-wrap"><table>
            <thead><tr><th>Client</th><th>Bill</th><th>Date</th><th className="num">Fees on bill</th><th className="num">TDS</th><th>In 26AS</th></tr></thead>
            <tbody>
              {d.items.map((t) => (
                <tr key={t.id}>
                  <td>{t.client_name}<div className="muted tiny">{t.client_pan ? `PAN ${t.client_pan}` : "No PAN saved"}</div></td>
                  <td className="nowrap"><Link to={`/bills/${t.bill_id}`}>{t.bill_no}</Link><div className="muted tiny">{t.receipt_no}</div></td>
                  <td className="nowrap">{formatDate(t.on)}</td>
                  <td className="num">{formatRupees(t.fees_paise)}</td>
                  <td className="num"><strong>{formatRupees(t.amount_paise)}</strong></td>
                  <td><label className="check"><input type="checkbox" checked={!!t.seen_on} onChange={() => mark(t)} /> {t.seen_on ? `Found, ${formatDate(t.seen_on)}` : "Not yet"}</label></td>
                </tr>
              ))}
              {!d.items.length && <tr><td colSpan={6} className="empty-cell">No TDS recorded for this year. Enter it with the payment on the bill.</td></tr>}
            </tbody>
          </table></div></div>
        </>
      )}
    </>
  );
}
