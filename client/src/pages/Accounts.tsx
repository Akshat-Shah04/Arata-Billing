import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { api, apiUpload, downloadFile, qs } from "../api";
import ClientPicker, { type Picked } from "../components/ClientPicker";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import Glide from "../components/Glide";
import { Bars, Lines } from "../components/Graphs";
import type { IconName } from "../components/Icon";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import { Figures, More, Row, Rows } from "../components/Rows";
import { rupees, dayText, formatDate, formatRupees, fyLabel, fyStartOf, paiseToInput, rupeesToPaise, todayISO } from "../money";
import type { BillSummary, Page } from "../types";
import { METHODS } from "./payrollParts";

/** Accounts (administrator): the bank statement matched with bills, office expenses, and the profit summary. */
function Tabs() {
  return (
    <nav className="report-tabs" aria-label="Accounts">
      <Glide chosen=".active" />
      <NavLink to="/accounts/bank">Bank statement</NavLink>
      <NavLink to="/accounts/expenses">Expenses</NavLink>
      <NavLink to="/accounts/profit">Profit summary</NavLink>
    </nav>
  );
}
function YearPicker({ fy, onChange }: { fy: number; onChange: (n: number) => void }) {
  const now = fyStartOf(todayISO())!;
  return <select aria-label="Financial year" value={fy} onChange={(e) => onChange(Number(e.target.value))}>{[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={now - n}>FY {fyLabel(now - n)}</option>)}</select>;
}

/* ---- Bank statement ---------------------------------------------------- */
interface Choice { bill_id: number; bill_no: string; balance_paise: number; amount_paise: number; tds_paise: number }
interface Suggestion { why: string; client_id: number; client_name: string; bills: Choice[] }
interface Line { id: number; on: string; narration: string; reference: string | null; credit_paise: number; debit_paise: number; ignored: string | null; links: { kind: string; label: string; paise: number }[]; recorded?: { kind: string; id: number; label: string; on: string }[]; suggestions?: Suggestion[] }
interface Preview { lines: number; fresh: number; already: number; skipped: number; from: string; to: string; credit_paise: number; debit_paise: number; sample: { on: string; narration: string; credit_paise: number; debit_paise: number }[] }

export function Bank() {
  const [show, setShow] = useState("open");
  const list = useLoad(() => api<{ items: Line[]; counts: { open: number; done: number; ignored: number } }>(`/bank/lines?show=${show}`), show);
  const [file, setFile] = useState<{ file: File; preview: Preview } | null>(null);
  const [matching, setMatching] = useState<Line | null>(null);
  const [spending, setSpending] = useState<Line | null>(null);
  const [aside, setAside] = useState<Line | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(p: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    try { await p(); setNotice(message); setMatching(null); setSpending(null); setAside(null); list.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const upload = async (f: File, save: boolean) => apiUpload<Preview>(`/bank/import${save ? "?save=true" : ""}`, new Blob([await f.arrayBuffer()], { type: "application/octet-stream" }));
  const settle = (l: Line, s: Suggestion) => run(() => api(`/bank/lines/${l.id}/settle`, { method: "POST", body: { bills: s.bills.map(({ bill_id, amount_paise, tds_paise }) => ({ bill_id, amount_paise, tds_paise })) } }), `Recorded for ${s.client_name}. The receipt is ready on the bill.`);
  const c = list.data?.counts;
  return (
    <>
      <PageHeader title="Bank statement" subtitle="Load the statement from your bank and tie each line to a bill or an expense. Nothing is recorded until you press a button.">
        <label className="btn primary">
          <Icon name="download" />Load a statement
          <input type="file" accept=".xlsx,.csv,.txt" style={{ display: "none" }} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; setError(""); setNotice(""); try { setFile({ file: f, preview: await upload(f, false) }); } catch (x) { setError((x as Error).message); } }} />
        </label>
      </PageHeader>
      <Tabs />
      {(list.error || (error && !matching && !spending && !aside && !file)) && <Message kind="error">{list.error || error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="card flush">
        <div className="filters"><Segmented label="Show" value={show} onChange={setShow} options={[{ value: "open", label: `To do${c ? ` (${c.open})` : ""}` }, { value: "done", label: `Matched${c ? ` (${c.done})` : ""}` }, { value: "ignored", label: `Set aside${c ? ` (${c.ignored})` : ""}` }]} /></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>In the bank</th><th className="num">Amount</th><th>{show === "open" ? "What it may be" : "What it was"}</th><th /></tr></thead>
          <tbody>
            {list.data?.items.map((l) => (
              <tr key={l.id}>
                <td className="nowrap">{formatDate(l.on)}</td>
                <td style={{ maxWidth: "20rem", overflowWrap: "anywhere" }}>{l.narration}{l.reference && <div className="muted tiny">{l.reference}</div>}</td>
                <td className="num nowrap"><strong style={{ color: l.credit_paise ? "var(--ok)" : undefined }}>{l.credit_paise ? "+" : "−"} {formatRupees(l.credit_paise || l.debit_paise)}</strong></td>
                <td>
                  {l.ignored}
                  {show === "done" && l.links.map((k, i) => <div key={i}>{k.label}</div>)}
                  {show === "open" && (l.recorded?.length ? l.recorded.map((r) => (
                    <div key={`${r.kind}${r.id}`} className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}><span>{r.label}<span className="muted tiny"> already entered, {formatDate(r.on)}</span></span><button disabled={busy} onClick={() => run(() => api(`/bank/lines/${l.id}/link`, { method: "POST", body: { kind: r.kind, id: r.id } }), "Matched.")}>Same one</button></div>
                  )) : l.suggestions?.length ? l.suggestions.slice(0, 2).map((s, i) => (
                    <div key={i} className="row" style={{ gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.3rem" }}>
                      <span><strong style={{ fontWeight: 600 }}>{s.client_name}</strong>, {s.bills.length === 1 ? `bill ${s.bills[0].bill_no}` : `${s.bills.length} bills`}<div className="muted tiny">{s.why}{s.bills.some((b) => b.tds_paise) && `: TDS ${formatRupees(s.bills.reduce((t, b) => t + b.tds_paise, 0))}`}</div></span>
                      <button className={i === 0 ? "primary" : ""} disabled={busy} onClick={() => settle(l, s)}>Record</button>
                    </div>
                  )) : <span className="muted small">{l.credit_paise ? "No bill fits. Choose one yourself." : "Not entered yet."}</span>)}
                </td>
                <td className="right nowrap">
                  {show === "open" ? (
                    <>
                      {l.credit_paise ? <button className="link" onClick={() => { setError(""); setMatching(l); }}>Choose bills</button> : <button className="link" onClick={() => { setError(""); setSpending(l); }}>Enter as expense</button>}
                      <button className="link" onClick={() => { setError(""); setAside(l); }}>Set aside</button>
                    </>
                  ) : <button className="link" disabled={busy} onClick={() => window.confirm(show === "done" ? "Open this line again?\n\nThe payment or expense stays as it is. Void it on the bill or under Expenses if it was wrong." : "Open this line again?") && run(() => api(`/bank/lines/${l.id}/reopen`, { method: "POST" }), "Open again.")}>Open again</button>}
                </td>
              </tr>
            ))}
            {list.data && !list.data.items.length && <tr><td colSpan={5} className="empty-cell">{show === "open" ? "Nothing to do. Download the statement from your bank as Excel or CSV and press Load a statement." : "Nothing here."}</td></tr>}
          </tbody>
        </table></div>
      </div>
      <Sheet open={file !== null} title="Load this statement?" subtitle={file?.file.name} onClose={() => { setFile(null); setError(""); }} busy={busy} submitDisabled={!file?.preview.fresh} submitLabel={file ? `Load ${file.preview.fresh} new ${file.preview.fresh === 1 ? "line" : "lines"}` : ""}
        onSubmit={async () => { setBusy(true); try { await upload(file!.file, true); setNotice(`${file!.preview.fresh} lines loaded.`); setFile(null); setShow("open"); list.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>
        {error && <Message kind="error">{error}</Message>}
        {file && (
          <>
            <dl className="facts">
              <dt>Period</dt><dd>{formatDate(file.preview.from)} to {formatDate(file.preview.to)}</dd>
              <dt>Lines</dt><dd>{file.preview.lines}{file.preview.already > 0 && `, of which ${file.preview.already} were loaded before and are left out`}{file.preview.skipped > 0 && `; ${file.preview.skipped} without an amount left out`}</dd>
              <dt>Received</dt><dd>{formatRupees(file.preview.credit_paise)}</dd>
              <dt>Paid out</dt><dd>{formatRupees(file.preview.debit_paise)}</dd>
            </dl>
            <p className="hint">Compare these totals with the statement before loading it.</p>
            {file.preview.sample.map((s, i) => <div key={i} className="small">{formatDate(s.on)}, {s.narration.slice(0, 50)}: {s.credit_paise ? `+ ${formatRupees(s.credit_paise)}` : `− ${formatRupees(s.debit_paise)}`}</div>)}
          </>
        )}
      </Sheet>
      <MatchSheet line={matching} error={error} busy={busy} onClose={() => setMatching(null)} onSave={(body, name) => void run(() => api(`/bank/lines/${matching!.id}/settle`, { method: "POST", body }), `Recorded for ${name}.`)} />
      <ExpenseSheet line={spending} onClose={() => setSpending(null)} onDone={() => { setSpending(null); setNotice("Expense entered."); list.reload(); }} />
      <AsideSheet line={aside} error={error} busy={busy} onClose={() => setAside(null)} onSave={(reason) => void run(() => api(`/bank/lines/${aside!.id}/ignore`, { method: "POST", body: { reason } }), "Set aside.")} />
    </>
  );
}

function AsideSheet({ line, error, busy, onClose, onSave }: { line: Line | null; error: string; busy: boolean; onClose: () => void; onSave: (reason: string) => void }) {
  const [why, setWhy] = useState("");
  useEffect(() => setWhy(""), [line]);
  return (
    <Sheet open={line !== null} title="Set aside" subtitle={line ? `${formatRupees(line.credit_paise || line.debit_paise)}, ${formatDate(line.on)}` : ""} onClose={onClose} busy={busy} submitDisabled={!why.trim()} onSubmit={() => onSave(why)}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="as-why">What is it?</label><input id="as-why" list="as-list" maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Transfer between own accounts" /><datalist id="as-list">{["Transfer between own accounts", "Partner's own money", "Tax paid", "Paid for a client", "Cash deposited", "Cash withdrawn"].map((x) => <option key={x} value={x} />)}</datalist></div>
    </Sheet>
  );
}

/** Choose the client and share the money over their bills; what is over becomes an advance. */
function MatchSheet({ line, error, busy, onClose, onSave }: { line: Line | null; error: string; busy: boolean; onClose: () => void; onSave: (body: object, name: string) => void }) {
  const [client, setClient] = useState<Picked | null>(null);
  const [bills, setBills] = useState<BillSummary[] | null>(null);
  const [amounts, setAmounts] = useState<Record<number, { got: string; tds: string }>>({});
  useEffect(() => { setClient(null); setBills(null); setAmounts({}); }, [line]);
  useEffect(() => {
    setBills(null);
    if (!client || !line) return;
    api<Page<BillSummary>>(`/bills${qs({ client_id: client.id, status: "outstanding", limit: 100 })}`).then((r) => {
      const list = [...r.items].sort((a, b) => a.bill_date.localeCompare(b.bill_date));
      let rest = line.credit_paise;
      setAmounts(Object.fromEntries(list.map((b) => { const a = Math.min(rest, b.balance_paise); rest -= a; return [b.id, { got: a ? paiseToInput(a) : "", tds: "" }]; })));
      setBills(list);
    }).catch(() => setBills([]));
  }, [client, line]);
  const rows = (bills ?? []).map((b) => ({ b, got: rupeesToPaise(amounts[b.id]?.got || "0"), tds: rupeesToPaise(amounts[b.id]?.tds || "0") }));
  const bad = rows.some((r) => r.got === null || r.tds === null || r.got + r.tds > r.b.balance_paise || (r.tds > 0 && !r.got));
  const used = rows.reduce((t, r) => t + (r.got ?? 0), 0);
  const left = (line?.credit_paise ?? 0) - used;
  const set = (id: number, p: object) => setAmounts({ ...amounts, [id]: { ...amounts[id], ...p } });
  return (
    <Sheet open={line !== null} wide title={line ? `${formatRupees(line.credit_paise)} received on ${formatDate(line.on)}` : ""} subtitle={line?.narration} onClose={onClose} busy={busy} submitLabel="Record" submitDisabled={!client || !bills || bad || left < 0}
      onSubmit={() => onSave({ bills: rows.filter((r) => r.got).map((r) => ({ bill_id: r.b.id, amount_paise: r.got, tds_paise: r.tds })), advance_client_id: left > 0 ? client!.id : null }, client!.name)}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="bm-client">From which client?</label><ClientPicker id="bm-client" value={client} onChange={setClient} /></div>
      {client && bills && (
        <>
          {bills.length === 0 ? <p>{client.name} has no unpaid bills, so all of it is kept as an advance.</p> : (
            <table style={{ marginTop: "0.8rem" }}>
              <thead><tr><th>Bill</th><th className="num">Due</th><th>Received for it</th><th>TDS kept back</th></tr></thead>
              <tbody>{rows.map(({ b, got, tds }) => (
                <tr key={b.id}><td>{b.bill_no}<div className="muted tiny">{formatDate(b.bill_date)}</div></td><td className="num">{formatRupees(b.balance_paise)}</td>
                  <td><input aria-label={`Received for bill ${b.bill_no}`} inputMode="decimal" style={{ maxWidth: "8rem" }} value={amounts[b.id]?.got ?? ""} aria-invalid={got === null || (got + (tds ?? 0)) > b.balance_paise} onChange={(e) => set(b.id, { got: e.target.value })} /></td>
                  <td><input aria-label={`TDS on bill ${b.bill_no}`} inputMode="decimal" style={{ maxWidth: "7rem" }} value={amounts[b.id]?.tds ?? ""} onChange={(e) => set(b.id, { tds: e.target.value })} /></td></tr>
              ))}</tbody>
            </table>
          )}
          <p style={{ color: left < 0 ? "var(--danger)" : undefined }}>{left < 0 ? `The bills add up to ${formatRupees(-left)} more than was received.` : left > 0 ? `${formatRupees(left)} is left over and will be kept as an advance of ${client.name}.` : "All of the money is used."}</p>
        </>
      )}
    </Sheet>
  );
}

/* ---- Expenses ---------------------------------------------------------- */
interface Expense { id: number; spent_on: string; category: string; paid_to: string | null; amount_paise: number; method: string; reference: string | null; notes: string | null; voided_at: string | null; void_reason: string | null }
interface ExpenseList { items: Expense[]; total_paise: number; categories: string[] }

function ExpenseSheet({ line, onClose, onDone, open = line !== null }: { line: Line | null; open?: boolean; onClose: () => void; onDone: () => void }) {
  const cats = useLoad(() => (open ? api<ExpenseList>("/expenses") : Promise.resolve(null)), `cats|${open}`);
  const [f, setF] = useState({ spent_on: todayISO(), category: "", paid_to: "", amount: "", method: "bank_transfer", reference: "", notes: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setError(""); setF({ spent_on: todayISO(), category: "", paid_to: "", amount: "", method: "bank_transfer", reference: "", notes: "" }); } }, [open, line]);
  const paise = rupeesToPaise(f.amount);
  async function save() {
    setBusy(true);
    setError("");
    try {
      if (line) await api(`/bank/lines/${line.id}/expense`, { method: "POST", body: { category: f.category, paid_to: f.paid_to, notes: f.notes } });
      else await api("/expenses", { method: "POST", body: { ...f, amount_paise: paise } });
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Office expense" subtitle={line ? `${formatRupees(line.debit_paise)} paid on ${formatDate(line.on)}: ${line.narration}` : "What the firm spent. Salaries come from Payroll by themselves, so leave them out here."} onClose={onClose} onSubmit={save} busy={busy} submitDisabled={!f.category.trim() || (!line && !paise)}>
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        <div className="field"><label htmlFor="x-cat">For</label><input id="x-cat" list="x-cats" maxLength={80} placeholder="e.g. Rent" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="x-cats">{cats.data?.categories.map((c) => <option key={c} value={c} />)}</datalist></div>
        <div className="field"><label htmlFor="x-to">Paid to (optional)</label><input id="x-to" maxLength={150} value={f.paid_to} onChange={(e) => setF({ ...f, paid_to: e.target.value })} /></div>
        {!line && (
          <>
            <div className="field"><label htmlFor="x-amt">Amount (₹)</label><input id="x-amt" inputMode="decimal" maxLength={15} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
            <div className="field"><label htmlFor="x-on">Date</label><input id="x-on" type="date" max={todayISO()} value={f.spent_on} onChange={(e) => setF({ ...f, spent_on: e.target.value })} /></div>
            <div className="field"><label htmlFor="x-how">How</label><select id="x-how" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="field"><label htmlFor="x-ref">Reference (optional)</label><input id="x-ref" maxLength={100} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
          </>
        )}
        <div className="field"><label htmlFor="x-notes">Notes (optional)</label><input id="x-notes" maxLength={300} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
      </div>
    </Sheet>
  );
}

const KINDS: [RegExp, IconName][] = [[/rent/i, "home"], [/electric|power|light/i, "bolt"], [/internet|phone|mobile|broadband/i, "wifi"], [/station|print|paper/i, "pencil"], [/travel|petrol|fuel|convey|car/i, "car"], [/salar|staff|wage/i, "payroll"], [/software|computer|subscription/i, "laptop"], [/bank|charge|interest/i, "accounts"], [/tax|fee/i, "rupee"], [/insur/i, "shield"], [/repair|maint/i, "dials"], [/tea|food|meal|office/i, "gift"], [/courier|post/i, "mail"]];
const expenseIcon = (c: string): IconName => KINDS.find(([re]) => re.test(c))?.[1] ?? "tag";

export function Expenses() {
  const [fy, setFy] = useState(fyStartOf(todayISO())!);
  const list = useLoad(() => api<ExpenseList>(`/expenses?fy=${fy}`), String(fy));
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = usePageSize();
  const items = list.data?.items ?? [];
  const shown = usePaged(items, page, size);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  return (
    <>
      <PageHeader title="Expenses" subtitle="A simple list of what the office spends, for the profit summary. It is not sent to Tally.">
        <YearPicker fy={fy} onChange={setFy} />
        <button className="primary" onClick={() => setOpen(true)}><Icon name="plus" />Enter an expense</button>
      </PageHeader>
      <Tabs />
      {list.error && <Message kind="error">{list.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="cols">
        <div>
          <Rows title={`Expenses, FY ${fyLabel(fy)}`} side="Newest first" cw="128px" dw="160px" empty={!!list.data && !items.length} none="No expenses entered for this year." foot={<Pager page={page} limit={size} total={items.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} />}>
            {shown.map((e) => <Row key={e.id} icon={expenseIcon(e.category)} a={e.voided_at ? <s className="muted">{e.category}</s> : e.category} b={[e.paid_to, e.notes, e.voided_at && `crossed out: ${e.void_reason}`].filter(Boolean).join(", ")} c={<>{rupees(e.amount_paise)}<small>{dayText(e.spent_on)}</small></>} tone="neutral" d={METHODS.find(([v]) => v === e.method)?.[1] ?? e.method} act={e.voided_at ? undefined : <button type="button" className="act" onClick={() => { setReason(""); setError(""); setVoiding(e); }}>Cross out</button>} />)}
          </Rows>
        </div>
        <div className="side">
          <Figures items={[{ k: "Spent this year", v: rupees(list.data?.total_paise ?? 0) }]} />
          <Lines title="By kind" items={[...items.filter((e) => !e.voided_at).reduce((m, e) => m.set(e.category, (m.get(e.category) ?? 0) + e.amount_paise), new Map<string, number>())].map(([name, value]) => ({ name, value }))} text={rupees} colour={2} />
          <More items={[{ icon: "rise", text: "Profit summary", to: "/accounts/profit" }, { icon: "accounts", text: "From the bank statement", to: "/accounts/bank" }]} />
        </div>
      </div>
      <ExpenseSheet line={null} open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); setNotice("Expense entered."); list.reload(); }} />
      <Sheet open={voiding !== null} tone="danger" title="Cross out this expense" subtitle={voiding ? `${voiding.category}, ${formatRupees(voiding.amount_paise)}. It stays on the list, crossed out.` : ""} onClose={() => setVoiding(null)} submitLabel="Cross out"
        onSubmit={() => void api(`/expenses/${voiding!.id}/void`, { method: "POST", body: { reason } }).then(() => { setVoiding(null); setNotice("Crossed out."); list.reload(); }).catch((e: Error) => setError(e.message))}>
        {error && <Message kind="error">{error}</Message>}
        <div className="field"><label htmlFor="xv">Reason</label><input id="xv" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      </Sheet>
    </>
  );
}

/* ---- Profit summary ------------------------------------------------------- */
interface Row { name: string; months: number[]; total: number }
interface Profit { label: string; months: string[]; income: Row[]; costs: Row[]; partners: Row[]; totals: { income: number; costs: number; before_partners: number; partners: number; profit: number }; income_months: number[]; costs_months: number[]; before_months: number[]; profit_months: number[] }
/** Without paise, so that twelve months fit side by side. The tiles and the Excel file have the exact figures. */
const whole = (p: number) => `${p < 0 ? "-" : ""}${Math.round(Math.abs(p) / 100).toLocaleString("en-IN")}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ProfitSummary() {
  const [fy, setFy] = useState(fyStartOf(todayISO())!);
  const r = useLoad(() => api<Profit>(`/profit?fy=${fy}`), String(fy));
  const [error, setError] = useState("");
  const p = r.data;
  const n = (v: number) => (v ? <span style={v < 0 ? { color: "var(--danger)" } : undefined}>{whole(v)}</span> : "–");
  const line = (name: string, months: number[], total: number, bold = false) => (
    <tr key={name}><td className="nowrap">{bold ? <strong>{name}</strong> : name}</td>{months.map((v, i) => <td key={i} className="num">{bold ? <strong>{n(v)}</strong> : n(v)}</td>)}<td className="num"><strong>{n(total)}</strong></td></tr>
  );
  return (
    <>
      <PageHeader title="Profit summary" subtitle="Fees less costs, month by month. Fees are counted when billed, without GST.">
        <YearPicker fy={fy} onChange={setFy} />
        <button className="primary" disabled={!p} onClick={() => downloadFile(`/profit.xlsx?fy=${fy}`, `Profit summary FY ${fyLabel(fy)}.xlsx`).catch((e: Error) => setError(e.message))}><Icon name="download" />Excel</button>
      </PageHeader>
      <Tabs />
      {(r.error || error) && <Message kind="error">{r.error || error}</Message>}
      {p && (
        <>
          <div className="tiles">
            <div className="tile"><div className="tile-label">Net fees</div><div className="tile-value">{formatRupees(p.totals.income)}</div></div>
            <div className="tile"><div className="tile-label">Salaries and expenses</div><div className="tile-value">{formatRupees(p.totals.costs)}</div></div>
            <div className={`tile${p.totals.before_partners < 0 ? " alert" : ""}`}><div className="tile-label">Profit before partners</div><div className="tile-value">{formatRupees(p.totals.before_partners)}</div></div>
            {p.partners.length > 0 && <div className="tile"><div className="tile-label">After partners&apos; share</div><div className="tile-value">{formatRupees(p.totals.profit)}</div><div className="tile-sub">Remuneration and interest {formatRupees(p.totals.partners)}</div></div>}
          </div>
          <Bars title="Fees and costs, month by month" names={p.months.map((m) => MON[Number(m.slice(5)) - 1])} series={[{ name: "Net fees", values: p.income_months }, { name: "Salaries and expenses", values: p.costs_months }]} text={rupees} none="Nothing in this year yet." />
          <Lines title="Where the money went" side={`FY ${p.label}`} items={p.costs.map((c) => ({ name: c.name, value: c.total }))} text={rupees} colour={2} none="No costs entered yet." />
          <div className="card flush"><div className="table-wrap"><table className="table-report">
            <thead><tr><th>FY {p.label}, ₹</th>{p.months.map((m) => <th key={m} className="num">{MON[Number(m.slice(5)) - 1]}</th>)}<th className="num">Year</th></tr></thead>
            <tbody>
              {p.income.map((x) => line(x.name, x.months, x.total))}
              {line("Net fees", p.income_months, p.totals.income, true)}
              {p.costs.map((x) => line(x.name, x.months, x.total))}
              {line("Total costs", p.costs_months, p.totals.costs, true)}
              {line("Profit before partners", p.before_months, p.totals.before_partners, true)}
              {p.partners.map((x) => line(x.name, x.months, x.total))}
              {p.partners.length > 0 && line("Profit left", p.profit_months, p.totals.profit, true)}
            </tbody>
          </table></div></div>
          <p className="section-foot" style={{ marginTop: 0 }}>For your own use while the year runs. It is not the final accounts: depreciation, interest on loans and income tax are not in it, and salaries appear once a month&apos;s payroll is finalised.</p>
        </>
      )}
    </>
  );
}
