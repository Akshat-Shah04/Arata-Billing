import { useEffect, useState } from "react";
import { Link, NavLink, useNavigate, useSearchParams } from "react-router-dom";
import { api, qs } from "../api";
import ClientPicker, { type Picked } from "../components/ClientPicker";
import Glide from "../components/Glide";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import { Figures, More, Row, Rows } from "../components/Rows";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { useDebounced, useLoad } from "../hooks";
import { dayText, fyLabel, fyStartOf, todayISO } from "../money";
import { named } from "../people";
import { useKept } from "../trail";
import type { Client } from "../types";
import { STATUS_WORDS as STATUS, STEP_TONE, dueText, workName, type Status, type Task } from "../work";

export interface DocType { id: number; name: string; shared: boolean; is_active: boolean; used: number }
interface Kind { title: string; no_bill: boolean; docs: number[] }

export function WorkTabs() {
  return (
    <nav className="report-tabs" aria-label="Work">
      <Glide chosen=".active" />
      <NavLink to="/work" end>Work</NavLink>
      <NavLink to="/work/dsc">DSC register</NavLink>
    </nav>
  );
}

type Show = "open" | "late" | "to_bill" | "done";
export default function Work() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const asked = params.get("show") ?? "open";
  const show = (["open", "late", "to_bill", "done"].includes(asked) ? asked : "open") as Show;
  const clientId = params.get("client_id") ?? "";
  const status = params.get("status") ?? "";
  const [text, setText] = useKept("search", "");
  const [view, setView] = useKept<"list" | "days">("view", "list");
  const [page, setPage] = useKept("page", 1);
  const [size, setSize] = usePageSize();
  const q = useDebounced(text);
  const list = useLoad(() => api<{ items: Task[] }>(`/work${qs({ show: show === "late" ? "open" : show, client_id: clientId, q, status })}`), `${show}|${clientId}|${q}|${status}`, true);
  const open = useLoad(() => api<{ items: Task[] }>("/work"), "open", true);
  const bill = useLoad(() => api<{ to_bill: number }>("/work/alerts"), "alerts", true);
  const docs = useLoad(() => api<{ items: DocType[] }>("/doc-types"), "docs");
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [first, setFirst] = useState<Picked | null>(null);
  const [managing, setManaging] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const today = todayISO();
  const go = (patch: Record<string, string>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k); setParams(n, { replace: true }); setPage(1); };
  // "Add work" on a client's page comes here with the client chosen.
  const addFor = params.get("add");
  useEffect(() => { if (!addFor) return; api<Client>(`/clients/${addFor}`).then((c) => { setFirst({ id: c.id, name: c.name }); setEditing("new"); }).catch((e: Error) => setError(e.message)); go({ add: "" }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [addFor]);
  const all = list.data?.items ?? [];
  const items = show === "late" ? all.filter((t) => t.late) : all;
  const shown = usePaged(items, page, size);
  const mine = open.data?.items ?? [];
  const n = { open: mine.length, late: mine.filter((t) => t.late).length, client: mine.filter((t) => t.status === "client").length, week: mine.filter((t) => t.due_on && t.due_on >= today && dueText(t.due_on, today) !== "" && Date.parse(t.due_on) - Date.parse(today) <= 7 * 86_400_000).length };
  return (
    <>
      <PageHeader title="Work" subtitle={open.data ? `${[n.late && `${n.late} late`, `${n.week} due this week`].filter(Boolean).join(", ")}.` : " "}>
        <button className="primary" onClick={() => { setFirst(null); setEditing("new"); }}>Add work</button>
      </PageHeader>
      <WorkTabs />
      {(error || list.error) && <Message kind="error">{error || list.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="cols">
        <div>
          <div className="search big"><Icon name="search" /><input type="search" aria-label="Search work" placeholder="Client or kind of work" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} /></div>
          <div className="row" style={{ marginBottom: "1.1rem" }}>
            <Segmented label="Show" value={show} onChange={(v) => go({ show: v === "open" ? "" : v, status: "" })} options={[{ value: "open", label: "Open" }, { value: "late", label: "Late" }, { value: "to_bill", label: "Done, not billed" }, { value: "done", label: "Finished" }]} />
            {(show === "open" || show === "late") && <Segmented label="How it is shown" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "days", label: "Across the days" }]} />}
          </div>
          {(clientId || status) && <Message kind="info"><span>{[clientId && `Only ${all[0] ? named(all[0]) : "one client"}`, status && STATUS[status as Status]].filter(Boolean).join(", ")}. <button className="link" onClick={() => go({ client_id: "", status: "" })}>Show all</button></span></Message>}
          {view === "days" && (show === "open" || show === "late") ? <Days items={items} today={today} /> : (
            <Rows title={{ open: "Open work", late: "Late", to_bill: "Done, not billed", done: "Finished" }[show]} side={show === "done" ? "Newest first" : show === "to_bill" ? undefined : "By last date"} cw="112px" dw="204px"
              empty={!!list.data && !items.length} none={{ open: "No open work. Press “Add work”.", late: "Nothing is late.", to_bill: "All finished work has been billed.", done: "Nothing is finished yet." }[show]}
              foot={<Pager page={page} limit={size} total={items.length} onPage={setPage} onLimit={(x) => { setSize(x); setPage(1); }} />}>
              {shown.map((t) => <Row key={t.id} name={t.client_name} a={named(t)} b={`${workName(t)}${t.docs_pending && t.status !== "done" ? `, ${t.docs_pending} ${t.docs_pending === 1 ? "paper" : "papers"} to come` : ""}`}
                c={t.status === "done" ? (t.done_on ? dayText(t.done_on) : "") : t.due_on ? <>{dayText(t.due_on)}{t.late && <small className="tone-danger">{dueText(t.due_on, today)}</small>}</> : "No date"}
                tone={t.late ? "danger" : STEP_TONE[t.status]} d={t.status === "done" ? (t.bill_no ? `Bill ${t.bill_no}` : t.no_bill ? "No bill needed" : "Not billed") : STATUS[t.status]} to={`/work/${t.id}`}
                act={t.to_bill ? <button type="button" className="act" onClick={() => navigate(`/bills/new?task=${t.id}&client_id=${t.client_id}`)}>Make the bill</button> : undefined} />)}
            </Rows>
          )}
        </div>
        <div className="side">
          <Figures items={[{ k: "Open", v: n.open, onClick: () => go({ show: "", status: "" }) }, { k: "Late", v: n.late, bad: n.late > 0, onClick: () => go({ show: "late", status: "" }) }, { k: "Waiting for client", v: n.client, onClick: () => go({ show: "", status: "client" }) }, { k: "Done, not billed", v: bill.data?.to_bill ?? 0, onClick: () => go({ show: "to_bill", status: "" }) }]} />
          <More items={[
            { icon: "clients", text: "The same work for several clients", onClick: () => { setFirst(null); setEditing("new"); } },
            { icon: "again", text: "Regular work", to: "/office?tab=regular" },
            { icon: "cal", text: "Due dates of the year", to: "/office?tab=dates" },
            { icon: "sheet", text: "List of papers", onClick: () => setManaging(true) },
          ]} />
        </div>
      </div>
      <TaskSheet task={editing} first={first} docs={docs.data?.items ?? []} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); list.reload(); open.reload(); }} onDocs={docs.reload} />
      <DocsSheet open={managing} docs={docs.data?.items ?? []} onClose={() => { setManaging(false); list.reload(); }} onChanged={docs.reload} />
    </>
  );
}

/** Open work against the next four weeks: a bar for each, ending on its last date. */
function Days({ items, today }: { items: Task[]; today: string }) {
  const SPAN = 28;
  const from = Date.parse(today);
  const at = (iso: string) => Math.round((Date.parse(iso) - from) / 86_400_000);
  const dated = items.filter((t) => t.due_on && at(t.due_on) <= SPAN).slice(0, 40);
  const later = items.length - dated.length;
  const marks = [0, 7, 14, 21, 28].map((d) => ({ d, name: d === 0 ? "Today" : dayText(new Date(from + d * 86_400_000).toISOString().slice(0, 10)) }));
  return (
    <section className="card">
      <div className="side-head"><h2>Across the days</h2><span className="muted small">The next four weeks</span></div>
      <div className="days-head" aria-hidden="true">{marks.map((m) => <span key={m.d} style={{ left: `${(m.d / SPAN) * 100}%` }}>{m.name}</span>)}</div>
      <div className="days">
        {marks.map((m) => <i key={m.d} style={{ left: `${(m.d / SPAN) * 100}%` }} />)}
        {dated.map((t, i) => { const d = at(t.due_on!); return <Link key={t.id} to={`/work/${t.id}`} className={`day-bar tone-${t.late ? "danger" : STEP_TONE[t.status]}`} style={{ width: `max(${(Math.max(1, d) / SPAN) * 100}%, 18rem)`, animationDelay: `${Math.min(i, 12) * 30}ms` }}><span><b>{named(t)}</b>{workName(t)}, {STATUS[t.status].toLowerCase()}</span><em>{d < 0 ? dueText(t.due_on!, today) : dayText(t.due_on!)}</em></Link>; })}
      </div>
      {!dated.length && <p className="muted">Nothing is due in these four weeks.</p>}
      {later > 0 && <p className="muted small" style={{ marginTop: 12 }}>{later} more {later === 1 ? "is" : "are"} due later or without a date.</p>}
    </section>
  );
}

export function TaskSheet({ task, first, docs, onClose, onDone, onDocs }: { task: Task | "new" | null; first?: Picked | null; docs: DocType[]; onClose: () => void; onDone: (m: string) => void; onDocs: () => void }) {
  const old = task !== null && task !== "new" ? task : null;
  const kinds = useLoad(() => (task === "new" ? api<{ items: Kind[] }>("/work/kinds") : Promise.resolve({ items: [] })), `kinds|${task === "new"}`);
  const [clients, setClients] = useState<Picked[]>([]);
  const [form, setForm] = useState({ title: "", fy: "", due: "", notes: "", no_bill: false });
  const [chosen, setChosen] = useState<number[]>([]);
  const [touched, setTouched] = useState(false);
  const [extra, setExtra] = useState({ name: "", shared: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const now = fyStartOf(todayISO())!;
  useEffect(() => {
    if (task === null) return;
    setError("");
    setClients(first ? [first] : []);
    setForm(old ? { title: old.title, fy: old.fy_start === null ? "" : String(old.fy_start), due: old.due_on ?? "", notes: old.notes ?? "", no_bill: old.no_bill } : { title: "", fy: String(now - 1), due: "", notes: "", no_bill: false });
    setChosen(old ? old.docs.map((d) => d.id) : []);
    setTouched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);
  function setTitle(title: string) {
    const k = kinds.data?.items.find((x) => x.title.toLowerCase() === title.trim().toLowerCase());
    setForm((f) => ({ ...f, title, ...(k ? { no_bill: k.no_bill } : {}) }));
    // The papers follow the kind of work until somebody has changed them by hand.
    if (k && !touched) setChosen(k.docs);
  }
  async function addDoc() {
    setError("");
    try {
      const d = await api<DocType>("/doc-types", { method: "POST", body: extra });
      setChosen([...chosen, d.id]);
      setExtra({ name: "", shared: false });
      onDocs();
    } catch (e) { setError((e as Error).message); }
  }
  async function submit() {
    if (!old && !clients.length) return setError("Choose a client");
    setBusy(true);
    setError("");
    const body = { title: form.title, fy_start: form.fy ? Number(form.fy) : null, due_on: form.due || null, notes: form.notes, no_bill: form.no_bill, docs: chosen };
    try {
      if (old) await api(`/work/${old.id}`, { method: "PUT", body: { ...body, status: old.status, rev: old.rev } });
      else await api("/work", { method: "POST", body: { ...body, client_ids: clients.map((c) => c.id) } });
      onDone(old ? "Saved." : `${form.title.trim()} added for ${clients.length === 1 ? clients[0].name : `${clients.length} clients`}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const remove = async () => { if (old && window.confirm(`Remove “${old.title}” for ${old.client_name}?`)) try { await api(`/work/${old.id}`, { method: "DELETE" }); onDone("Removed."); } catch (e) { setError((e as Error).message); } };
  const shown = docs.filter((d) => d.is_active || chosen.includes(d.id));
  const box = (d: DocType) => <label key={d.id} className="check"><input type="checkbox" checked={chosen.includes(d.id)} onChange={(e) => { setTouched(true); setChosen(e.target.checked ? [...chosen, d.id] : chosen.filter((x) => x !== d.id)); }} /> {d.name}</label>;
  return (
    <Sheet open={task !== null} wide title={old ? `${workName(old)}, ${old.client_name}` : "Add work"} subtitle={old ? undefined : "For one client, or the same work for several at once."} onClose={onClose} onSubmit={submit} submitLabel="Save" busy={busy} submitDisabled={!form.title.trim()}>
      {error && <Message kind="error">{error}</Message>}
      {!old && (
        <div className="field">
          <label htmlFor="w-client">Clients</label>
          {clients.length > 0 && <div className="doc-chips" style={{ marginBottom: "0.4rem" }}>{clients.map((c) => <button type="button" key={c.id} className="doc-chip" title="Remove" onClick={() => setClients(clients.filter((x) => x.id !== c.id))}>{c.name} ×</button>)}</div>}
          <ClientPicker id="w-client" value={null} onChange={(c) => c && !clients.some((x) => x.id === c.id) && setClients([...clients, c])} />
        </div>
      )}
      <div className="grid" style={{ marginTop: "0.85rem" }}>
        <div className="field"><label htmlFor="w-title">Work</label><input id="w-title" list="w-kinds" maxLength={200} placeholder="e.g. Income tax return" value={form.title} onChange={(e) => setTitle(e.target.value)} /><datalist id="w-kinds">{kinds.data?.items.map((k) => <option key={k.title} value={k.title} />)}</datalist></div>
        <div className="field"><label htmlFor="w-fy">Financial year</label><select id="w-fy" value={form.fy} onChange={(e) => setForm({ ...form, fy: e.target.value })}><option value="">Not for a year</option>{[1, 0, -1, -2, -3, -4, -5, -6, -7].map((n) => <option key={n} value={now + n}>FY {fyLabel(now + n)}</option>)}</select></div>
        <div className="field"><label htmlFor="w-due">Due date</label><input id="w-due" type="date" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></div>
      </div>
      <div className="section-label" style={{ marginTop: "1rem" }}>Papers needed</div>
      <div className="small muted">Once for the client, ticked on all their work</div>
      <div className="checks">{shown.filter((d) => d.shared).map(box)}</div>
      <div className="small muted" style={{ marginTop: "0.6rem" }}>Afresh for each piece of work</div>
      <div className="checks">{shown.filter((d) => !d.shared).map(box)}</div>
      <div className="row" style={{ marginTop: "0.6rem", flexWrap: "wrap", gap: "0.5rem" }}>
        <input aria-label="Another paper" placeholder="Another paper" style={{ maxWidth: "15rem" }} maxLength={120} value={extra.name} onChange={(e) => setExtra({ ...extra, name: e.target.value })} />
        <label className="check"><input type="checkbox" checked={extra.shared} onChange={(e) => setExtra({ ...extra, shared: e.target.checked })} /> same one for all work</label>
        <button type="button" disabled={!extra.name.trim()} onClick={addDoc}>Add to the list</button>
      </div>
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="w-notes">Notes (optional)</label><textarea id="w-notes" rows={2} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
      <label className="check"><input type="checkbox" checked={form.no_bill} onChange={(e) => setForm({ ...form, no_bill: e.target.checked })} /> No separate bill (covered by another fee, or free)</label>
      {old && <button type="button" className="link danger" style={{ paddingLeft: 0 }} onClick={remove}>Remove this work</button>}
    </Sheet>
  );
}

function DocsSheet({ open, docs, onClose, onChanged }: { open: boolean; docs: DocType[]; onClose: () => void; onChanged: () => void }) {
  const [error, setError] = useState("");
  const save = (d: DocType, p: Partial<DocType>) => { const n = { ...d, ...p }; setError(""); api(`/doc-types/${d.id}`, { method: "PUT", body: { name: n.name, shared: n.shared, is_active: n.is_active } }).then(onChanged).catch((e: Error) => setError(e.message)); };
  return (
    <Sheet open={open} wide title="List of papers" subtitle="Choose which papers come once for the client, and which are needed afresh for each piece of work." onClose={onClose} onSubmit={onClose} submitLabel="Done">
      {error && <Message kind="error">{error}</Message>}
      <table>
        <thead><tr><th>Paper</th><th>Once received</th><th>Offer it for new work</th></tr></thead>
        <tbody>{docs.map((d) => (
          <tr key={d.id} className={d.is_active ? "" : "dim"}>
            <td><input aria-label="Document name" defaultValue={d.name} maxLength={120} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== d.name && save(d, { name: e.target.value })} /></td>
            <td><select aria-label={`${d.name}: once received`} value={d.shared ? "1" : "0"} onChange={(e) => save(d, { shared: e.target.value === "1" })}><option value="1">Ticked on all of the client&apos;s work</option><option value="0">Ticked on that work only</option></select></td>
            <td><label className="check"><input type="checkbox" checked={d.is_active} onChange={(e) => save(d, { is_active: e.target.checked })} /> Yes</label></td>
          </tr>
        ))}</tbody>
      </table>
    </Sheet>
  );
}
