import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, downloadFile, qs } from "../api";
import { useAuth } from "../auth";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import RepeatTag from "../components/RepeatTag";
import { Figures, More, Row, Rows } from "../components/Rows";
import Segmented from "../components/Segmented";
import { statusOf } from "../components/StatusBadge";
import UpdateAlert from "../components/UpdateAlert";
import WorkAlert from "../components/WorkAlert";
import { useDebounced, useLoad } from "../hooks";
import { dayText, fyLabel, rupees } from "../money";
import { formal, named } from "../people";
import { useKept } from "../trail";
import type { BillSummary, BillsTotals, Client, ClientGroup, FinancialYear, Page } from "../types";

type Status = "" | "outstanding" | "overdue" | "paid" | "cancelled";
const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: "", label: "All" },
  { value: "outstanding", label: "Unpaid" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "cancelled", label: "Cancelled" },
];

/** One line for each client who has something to pay, the longest overdue first. */
interface Owing { client_id: number; client_name: string; client_title: string | null; balance_paise: number; overdue_paise: number; days_overdue: number; bills: { due_date: string | null }[] }
function WhoOwes({ onRemindAll }: { onRemindAll: () => void }) {
  const { data } = useLoad(() => api<{ items: Owing[] }>("/reminders"), "owing");
  const [all, setAll] = useKept("owes-all", false);
  const [page, setPage] = useKept("owes-page", 1);
  const [size, setSize] = usePageSize();
  const items = data?.items ?? [];
  const paged = usePaged(items, page, size);
  if (!items.length) return null;
  const most = Math.max(...items.map((c) => c.balance_paise));
  const next = (c: Owing) => c.bills.map((b) => b.due_date).filter(Boolean).sort()[0];
  return (
    <Rows title="Who owes what" side={<button type="button" className="link" onClick={onRemindAll}>Remind all</button>} cw="150px" dw="170px"
      foot={items.length > 5 && <>{all && <Pager page={page} limit={size} total={items.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} />}<div style={{ padding: "6px 8px 4px" }}><button type="button" className="link" onClick={() => { setAll(!all); setPage(1); }}>{all ? "Show only five" : `All ${items.length} clients`}</button></div></>}>
      {(all ? paged : items.slice(0, 5)).map((c) => <Row key={c.client_id} name={c.client_name} a={named(c)} b={`${c.bills.length} ${c.bills.length === 1 ? "bill" : "bills"}`}
        c={<><strong style={{ fontWeight: 600 }}>{rupees(c.balance_paise)}</strong><span className="thin-bar" style={{ "--w": `${Math.max(3, (c.balance_paise / most) * 100)}%`, "--c": c.overdue_paise > 0 ? "var(--danger)" : "var(--chart-1)" } as React.CSSProperties} /></>}
        tone={c.overdue_paise > 0 ? "danger" : "info"} d={c.overdue_paise > 0 ? `${c.days_overdue} ${c.days_overdue === 1 ? "day" : "days"} overdue` : next(c) ? `Due ${dayText(next(c)!)}` : "To pay"} to={`/bills?client_id=${c.client_id}&status=outstanding`} />)}
    </Rows>
  );
}

export default function Bills() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // Filters live in the address, so Back returns to the same list and a filtered list can be bookmarked.
  const [params, setParams] = useSearchParams();
  const fy = params.get("fy") ?? "";
  const groupId = params.get("group_id") ?? "";
  const status = (params.get("status") ?? "") as Status;
  const clientId = params.get("client_id") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const [search, setSearch] = useState(params.get("q") ?? "");
  const q = useDebounced(search);
  const [exportError, setExportError] = useState("");
  const [size, setSize] = usePageSize();
  const [exporting, setExporting] = useState(false);

  function setFilter(patch: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    setParams(next, { replace: true });
  }

  const years = useLoad(() => api<{ items: FinancialYear[] }>("/bills/financial-years"), "years");
  const totals = useLoad(() => api<BillsTotals>(`/bills/summary${qs({ fy, group_id: groupId })}`), `sum|${fy}|${groupId}`);
  const groups = useLoad(() => api<{ items: ClientGroup[] }>("/client-groups"), "groups");
  const client = useLoad(() => (clientId ? api<Client>(`/clients/${clientId}`) : Promise.resolve(null)), `client|${clientId}`);
  const { data, error, loading } = useLoad(
    () => api<Page<BillSummary>>(`/bills${qs({ q, fy, status, client_id: clientId, group_id: groupId, page, limit: size })}`),
    `${q}|${fy}|${status}|${clientId}|${groupId}|${page}|${size}`,
  );

  async function exportCsv() {
    setExportError("");
    setExporting(true);
    try {
      await downloadFile(`/exports/bills.csv${qs({ q, fy, status, client_id: clientId, group_id: groupId })}`, "bills.csv");
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const t = totals.data;
  const filtered = Boolean(q || fy || status || clientId || groupId);
  const admin = user?.role === "admin";
  return (
    <>
      <PageHeader title="Bills" subtitle={fy ? `Financial year ${fyLabel(Number(fy))}` : t && t.outstanding_count ? `${t.outstanding_count} ${t.outstanding_count === 1 ? "bill" : "bills"} still to be paid.` : "All financial years"}>
        <Link to="/bills/new" className="btn primary">New bill</Link>
      </PageHeader>
      <WorkAlert />
      {admin && <UpdateAlert />}
      {exportError && <Message kind="error">{exportError}</Message>}
      <div className="cols">
        <div>
          {!filtered && <WhoOwes onRemindAll={() => navigate("/reminders?all=1")} />}
          <div className="search big"><Icon name="search" /><input type="search" aria-label="Search bills" placeholder="Client or bill number" value={search} onChange={(e) => { setSearch(e.target.value); setFilter({ q: e.target.value }); }} /></div>
          <div className="row" style={{ marginBottom: "1.1rem" }}>
            <Segmented label="Show bills" options={STATUS_OPTIONS} value={status} onChange={(v) => setFilter({ status: v })} />
            <select aria-label="Financial year" style={{ width: "auto" }} value={fy} onChange={(e) => setFilter({ fy: e.target.value })}><option value="">All years</option>{years.data?.items.map((y) => <option key={y.fy_start} value={y.fy_start}>FY {y.label}</option>)}</select>
            {(groups.data?.items.length ?? 0) > 0 && <select aria-label="Family or group" style={{ width: "auto" }} value={groupId} onChange={(e) => setFilter({ group_id: e.target.value })}><option value="">All families</option>{groups.data?.items.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
          </div>
          {clientId && <Message kind="info"><span>Only the bills of <strong>{client.data ? formal(client.data) : "this client"}</strong>. <button className="link" onClick={() => setFilter({ client_id: "" })}>Show all clients</button></span></Message>}
          {error && <Message kind="error">{error}</Message>}
          <Rows title="Bills" side="Newest first" cw="122px" dw="140px" empty={!!data && !data.items.length && !loading} none={filtered ? "No bill matches. Try another search, state or year." : <>No bills yet. <Link to="/bills/new">Make the first bill</Link></>}
            foot={data && <Pager page={data.page} limit={size} total={data.total} onPage={(p) => setFilter({ page: String(p) })} onLimit={(n) => { setSize(n); setFilter({}); }} />}>
            {data?.items.map((b) => {
              const s = statusOf(b);
              const total = b.total_paise - b.credited_paise - b.discount_paise;
              const items = b.items.slice(0, 3).map((i) => i.description).join(", ") + (b.items.length > 3 ? ` and ${b.items.length - 3} more` : "");
              return <Row key={b.id} name={b.client_name} a={<>{named(b)}{b.repeat_id && <> <RepeatTag on /></>}{b.is_opening && <span className="badge neutral" style={{ marginLeft: 6 }}>Opening balance</span>}{b.client_deleted && <span className="badge plain" style={{ marginLeft: 6 }}>removed client</span>}</>}
                b={`${b.bill_no}, ${dayText(b.bill_date)}${items ? `. ${items}` : ""}`}
                c={b.state === "cancelled" ? <s className="muted">{rupees(b.total_paise)}</s> : <>{rupees(total)}{b.state === "open" && b.balance_paise !== total && <small>{rupees(b.balance_paise)} left</small>}</>}
                tone={s.tone} d={<>{s.text}{b.state === "open" && b.due_date && !b.overdue && <small className="muted" style={{ display: "block", fontWeight: 400 }}>by {dayText(b.due_date)}</small>}</>} to={`/bills/${b.id}`} />;
            })}
          </Rows>
        </div>
        <div className="side">
          {t && <Figures items={[
            { k: "To collect", v: rupees(t.outstanding_paise), onClick: () => setFilter({ status: "outstanding" }) },
            { k: "Overdue", v: rupees(t.overdue_paise), bad: t.overdue_paise > 0, onClick: () => setFilter({ status: "overdue" }) },
            { k: "Received", v: rupees(t.collected_paise), onClick: () => setFilter({ status: "paid" }) },
            // Fees and their GST, less credit notes and discounts. Amounts paid on clients' behalf are not fees.
            { k: t.gst_paise ? "Fees billed, with GST" : "Fees billed", v: rupees(t.billed_paise - t.reimbursement_paise - t.credited_paise - t.discount_paise) },
          ]} />}
          <More items={[
            { icon: "again", text: "Repeat bills", to: "/repeat-bills" },
            { icon: "swap", text: "Advances", to: "/advances" },
            { icon: "bell", text: "Reminders", to: "/reminders" },
            { icon: "save", text: exporting ? "Preparing…" : "These bills in Excel", onClick: () => void exportCsv() },
            admin && { icon: "clock", text: "How old the dues are", to: "/reports/ages" },
          ]} />
        </div>
      </div>
    </>
  );
}
