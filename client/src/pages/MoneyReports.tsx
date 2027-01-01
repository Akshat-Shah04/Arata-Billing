import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { api, downloadFile } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import { useList } from "../components/Pager";
import PageHeader from "../components/PageHeader";
import RepeatTag from "../components/RepeatTag";
import { useLoad } from "../hooks";
import Glide from "../components/Glide";
import { Lines } from "../components/Graphs";
import { named } from "../people";
import { rupees, formatDate, formatRupees, fyLabel, fyStartOf, todayISO } from "../money";

/** The reports, side by side under Reports. */
export function ReportTabs() {
  return (
    <nav className="report-tabs" aria-label="Reports">
      <Glide chosen=".active" />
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

interface Age { client_id: number; client_name: string; client_title?: string | null; client_phone: string | null; bills: number; oldest_days: number; repeat: boolean; not_due: number; d30: number; d60: number; d90: number; older: number; total: number; advance: number }
const COLS: [keyof Age & ("not_due" | "d30" | "d60" | "d90" | "older"), string][] = [["not_due", "Not due yet"], ["d30", "1 to 30 days"], ["d60", "31 to 60"], ["d90", "61 to 90"], ["older", "Over 90"]];

export function AgesReport() {
  const r = useLoad(() => api<{ on: string; items: Age[]; totals: Record<string, number> }>("/ages"), "ages");
  const dl = useDownload();
  const d = r.data;
  const [shown, pager] = useList(d?.items ?? []);
  return (
    <>
      <PageHeader title="Dues by age" subtitle={`Who owes what, and for how many days past the due date${d ? `, as on ${formatDate(d.on)}` : ""}.`}>
        <button className="primary" disabled={dl.busy || !d} onClick={() => dl.get("/ages.xlsx", "Dues by age.xlsx")}><Icon name="download" />Excel</button>
      </PageHeader>
      <ReportTabs />
      {(r.error || dl.error) && <Message kind="error">{r.error || dl.error}</Message>}
      {d && (
        <>
          <div className="two-graphs">
            <Lines title="By age" side={`${rupees(d.totals.total)} in all`} inOrder items={COLS.map(([k, name]) => ({ name, value: d.totals[k] }))} text={(n) => `${rupees(n)}${d.totals.total ? `, ${Math.round((n / d.totals.total) * 100)}%` : ""}`} />
            <Lines title="Who owes the most" items={shown.map((c) => ({ name: named(c), value: c.total }))} text={rupees} colour={3} most={5} />
          </div>
          <div className="card flush"><div className="table-wrap"><table>
            <thead><tr><th>Client</th>{COLS.map(([k, l]) => <th key={k} className="num">{l}</th>)}<th className="num">Total</th></tr></thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.client_id}>
                  <td><Link to={`/bills?client_id=${c.client_id}&status=outstanding`}>{named(c)}</Link> <RepeatTag on={c.repeat} /><div className="muted tiny">{c.bills} {c.bills === 1 ? "bill" : "bills"}{c.oldest_days ? `, oldest ${c.oldest_days} days late` : ""}{c.advance ? `, unused advance ${formatRupees(c.advance)}` : ""}</div></td>
                  {COLS.map(([k]) => <td key={k} className="num" style={k === "older" && c[k] ? { color: "var(--danger)", fontWeight: 600 } : undefined}>{c[k] ? formatRupees(c[k]) : "–"}</td>)}
                  <td className="num"><strong>{formatRupees(c.total)}</strong></td>
                </tr>
              ))}
              {d.items.length > 0 && <tr><td><strong>Total</strong></td>{COLS.map(([k]) => <td key={k} className="num"><strong>{formatRupees(d.totals[k])}</strong></td>)}<td className="num"><strong>{formatRupees(d.totals.total)}</strong></td></tr>}
              {!d.items.length && <tr><td colSpan={7} className="empty-cell">Nothing is due.</td></tr>}
            </tbody>
          </table></div>{pager}</div>
        </>
      )}
    </>
  );
}

interface Tds { id: number; receipt_no: string; on: string; amount_paise: number; seen_on: string | null; bill_id: number; bill_no: string; fees_paise: number; client_id: number; client_name: string; client_title?: string | null; client_pan: string | null }
export function TdsReport() {
  const now = fyStartOf(todayISO())!;
  const [fy, setFy] = useState(now);
  const r = useLoad(() => api<{ items: Tds[]; total_paise: number; seen_paise: number }>(`/tds?fy=${fy}`), String(fy));
  const dl = useDownload();
  const [error, setError] = useState("");
  const d = r.data;
  const [shown, pager] = useList(d?.items ?? []);
  const mark = (t: Tds) => api(`/tds/${t.id}/seen`, { method: "PUT", body: { seen: !t.seen_on } }).then(r.reload).catch((e: Error) => setError(e.message));
  return (
    <>
      <PageHeader title="TDS deducted by clients" subtitle="Tax your clients kept back from your fees. Tick each one when you find it in Form 26AS, called Form 168 from FY 2026-27.">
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
            <div className={`tile${d.total_paise > d.seen_paise ? " alert" : ""}`}><div className="tile-label">Not found yet</div><div className="tile-value">{formatRupees(d.total_paise - d.seen_paise)}</div><div className="tile-sub">Ask these clients for Form 16A (Form 131 from FY 2026-27)</div></div>
          </div>
          {d.items.length > 0 && <div className="two-graphs">
            <Lines title="TDS by client" items={[...d.items.reduce((m, t) => m.set(named(t), (m.get(named(t)) ?? 0) + t.amount_paise), new Map<string, number>())].map(([name, value]) => ({ name, value }))} text={rupees} />
            <Lines title="Found in 26AS, or not yet" items={[{ name: "Found", value: d.seen_paise }, { name: "Not found yet", value: d.total_paise - d.seen_paise }]} text={rupees} colour={1} />
          </div>}
          <div className="card flush"><div className="table-wrap"><table>
            <thead><tr><th>Client</th><th>Bill</th><th>Date</th><th className="num">Fees on bill</th><th className="num">TDS</th><th>In 26AS</th></tr></thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td>{named(t)}<div className="muted tiny">{t.client_pan ? `PAN ${t.client_pan}` : "No PAN saved"}</div></td>
                  <td className="nowrap"><Link to={`/bills/${t.bill_id}`}>{t.bill_no}</Link><div className="muted tiny">{t.receipt_no}</div></td>
                  <td className="nowrap">{formatDate(t.on)}</td>
                  <td className="num">{formatRupees(t.fees_paise)}</td>
                  <td className="num"><strong>{formatRupees(t.amount_paise)}</strong></td>
                  <td><label className="check"><input type="checkbox" checked={!!t.seen_on} onChange={() => mark(t)} /> {t.seen_on ? `Found, ${formatDate(t.seen_on)}` : "Not yet"}</label></td>
                </tr>
              ))}
              {!d.items.length && <tr><td colSpan={6} className="empty-cell">No TDS recorded for this year. Enter it with the payment on the bill.</td></tr>}
            </tbody>
          </table></div>{pager}</div>
        </>
      )}
    </>
  );
}
