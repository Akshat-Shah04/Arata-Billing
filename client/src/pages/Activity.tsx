import { useState } from "react";
import { Link } from "react-router-dom";
import { api, downloadFile, qs } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager from "../components/Pager";
import { useDebounced, useLoad } from "../hooks";
import type { Page } from "../types";

interface Entry { id: number; at: string; who: string; what: string; detail: string | null }
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");

/** Everything that was changed: when, by whom, and which bill or client. It can be read here, not altered. */
export default function Activity() {
  const [text, setText] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const q = useDebounced(text);
  const r = useLoad(() => api<Page<Entry>>(`/activity${qs({ q, ...range, page })}`), `${q}|${range.from}|${range.to}|${page}`);
  return (
    <>
      <PageHeader title="Activity log" subtitle="Every change, with who made it and when. Nobody can edit this list in the software.">
        <Link className="btn" to="/settings">Back to Settings</Link>
        <button className="primary" onClick={() => downloadFile(`/activity.csv${qs({ q, ...range })}`, "activity.csv").catch((e: Error) => setError(e.message))}><Icon name="download" />Excel (CSV)</button>
      </PageHeader>
      {(r.error || error) && <Message kind="error">{r.error || error}</Message>}
      <div className="card flush">
        <div className="filters">
          <div className="search"><Icon name="search" /><input aria-label="Search" placeholder="Search a bill number, client or action" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} /></div>
          <input type="date" aria-label="From" value={range.from} onChange={(e) => { setRange({ ...range, from: e.target.value }); setPage(1); }} />
          <input type="date" aria-label="To" value={range.to} onChange={(e) => { setRange({ ...range, to: e.target.value }); setPage(1); }} />
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>What</th><th>Details</th><th>Who</th></tr></thead>
          <tbody>
            {r.data?.items.map((e) => <tr key={e.id}><td className="nowrap">{when(e.at)}</td><td>{e.what}</td><td>{e.detail}</td><td>{e.who}</td></tr>)}
            {r.data && !r.data.items.length && <tr><td colSpan={4} className="empty-cell">Nothing found.</td></tr>}
          </tbody>
        </table></div>
        {r.data && <Pager page={r.data.page} limit={r.data.limit} total={r.data.total} onPage={setPage} />}
      </div>
    </>
  );
}
