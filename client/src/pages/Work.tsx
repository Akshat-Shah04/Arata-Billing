import { useEffect, useState } from "react";
import { Link, NavLink, useNavigate, useSearchParams } from "react-router-dom";
import { api, qs } from "../api";
import ClientPicker, { type Picked } from "../components/ClientPicker";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { useDebounced, useLoad } from "../hooks";
import { formatDate, fyLabel, fyStartOf, todayISO } from "../money";
import type { Settings } from "../types";
import { STATUS_WORDS as STATUS, workName, type Person, type Status, type Task } from "../work";
import { ProgressSheet, activePeople } from "../components/WorkParts";
import { whatsappNumber } from "./BillView";

interface DocType { id: number; name: string; shared: boolean; is_active: boolean; used: number }
interface Kind { title: string; no_bill: boolean; docs: number[] }

export function WorkTabs() {
  return (
    <nav className="report-tabs" aria-label="Work">
      <NavLink to="/work" end>Work</NavLink>
      <NavLink to="/work/dsc">DSC register</NavLink>
    </nav>
  );
}

export default function Work() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const show = params.get("show") ?? "open";
  const clientId = params.get("client_id") ?? "";
  const personId = params.get("person_id") ?? "";
  const status = params.get("status") ?? "";
  const [text, setText] = useState("");
  const q = useDebounced(text);
  const list = useLoad(() => api<{ items: Task[] }>(`/work${qs({ show, client_id: clientId, q, person_id: personId, status })}`), `${show}|${clientId}|${q}|${personId}|${status}`);
  const docs = useLoad(() => api<{ items: DocType[] }>("/doc-types"), "docs");
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const people = useLoad(() => api<{ items: Person[] }>("/office/people"), "people");
  const [moving, setMoving] = useState<{ t: Task; to?: Status } | null>(null);
  const [asking, setAsking] = useState<Task | null>(null);
  const [managing, setManaging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const act = (p: Promise<unknown>) => { setError(""); p.then(list.reload).catch((e: Error) => setError(e.message)); };
  const items = list.data?.items ?? [];
  const go = (patch: Record<string, string>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k); setParams(n, { replace: true }); };
  return (
    <>
      <PageHeader title="Work" subtitle="What is in hand for each client, which documents are still to come, and what is done but not billed.">
        <button onClick={() => setManaging(true)}>Documents list</button>
        <button className="primary" onClick={() => setEditing("new")}><Icon name="plus" />Add work</button>
      </PageHeader>
      <WorkTabs />
      {(error || list.error) && <Message kind="error">{error || list.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="card flush">
        <div className="filters">
          <div className="search"><Icon name="search" /><input aria-label="Search work" placeholder="Search client or work" value={text} onChange={(e) => setText(e.target.value)} /></div>
          <Segmented label="Show" value={show} onChange={(v: string) => go({ show: v === "open" ? "" : v })} options={[{ value: "open", label: "Open" }, { value: "to_bill", label: "Done, not billed" }, { value: "done", label: "Done" }, { value: "all", label: "All" }]} />
          <select aria-label="Status" value={status} onChange={(e) => go({ status: e.target.value })}><option value="">Any status</option>{Object.entries(STATUS).filter(([v]) => v !== "done").map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select aria-label="Who" value={personId} onChange={(e) => go({ person_id: e.target.value })}><option value="">Everyone</option>{people.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {clientId && <button className="link" onClick={() => go({ client_id: "" })}>Show all clients</button>}
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Client and work</th><th>Documents</th><th>Due</th><th>Status</th><th /></tr></thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id}>
                <td><Link to={`/clients/${t.client_id}`}><strong style={{ fontWeight: 600 }}>{t.client_name}</strong></Link><div>{t.title}{t.fy_start !== null && <span className="muted"> · FY {fyLabel(t.fy_start)}</span>}</div>{t.notes && <div className="muted tiny">{t.notes}</div>}<div className="muted tiny">{t.doer_name ?? "Nobody does this yet"}</div></td>
                <td style={{ minWidth: "14rem" }}>
                  {t.docs.length === 0 ? <span className="muted small">None needed</span> : (
                    <>
                      <span className="small">{t.docs_pending ? `${t.docs_pending} of ${t.docs.length} to come` : "All received"}</span>
                      <div className="doc-chips">
                        {t.docs.map((d) => (
                          <button key={d.id} className={`doc-chip${d.received_on ? " got" : ""}`} title={d.received_on ? `Received ${formatDate(d.received_on)}${d.shared ? ". Kept for all of this client's work" : ""}. Press to undo` : d.also_on ? `Received for ${d.also_on}. Press if the same one is enough here` : `Press when it is received${d.shared ? ". It will be ticked on all of this client's work" : ""}`}
                            onClick={() => act(api(`/work/${t.id}/docs/${d.id}`, { method: "PUT", body: { received: !d.received_on } }))}>
                            {d.name}{!d.received_on && d.also_on && " *"}
                          </button>
                        ))}
                      </div>
                      {t.docs.some((d) => !d.received_on && d.also_on) && <div className="muted tiny">* came for other work: {[...new Set(t.docs.filter((d) => !d.received_on && d.also_on).map((d) => d.also_on))].join(", ")}</div>}
                      {t.docs_pending > 0 && t.status !== "done" && <button className="link tiny" style={{ paddingLeft: 0 }} onClick={() => setAsking(t)}>Ask the client{t.asked_on ? ` again (asked ${formatDate(t.asked_on)})` : ""}</button>}
                    </>
                  )}
                </td>
                <td className="nowrap">{t.due_on ? formatDate(t.due_on) : "–"}{t.late && <div><span className="badge danger">Late</span></div>}</td>
                <td>
                  <select style={{ minWidth: "8.2rem" }} aria-label={`Status of ${t.title} for ${t.client_name}`} value={t.status} onChange={(e) => setMoving({ t, to: e.target.value as Status })}>{Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  {t.done_on && <div className="muted tiny">{formatDate(t.done_on)}{t.ack_no && `, ack. ${t.ack_no}`}</div>}
                  {(t.next_step || t.next_on) && <div className="small" style={{ marginTop: "0.25rem" }}>Next: {[t.next_step, t.next_on && formatDate(t.next_on)].filter(Boolean).join(", ")}</div>}
                  {t.stale && <div><span className="badge danger">Not touched for {t.days_quiet} days</span></div>}
                </td>
                <td className="right nowrap">
                  {t.bill_id ? <Link className="link-action" to={`/bills/${t.bill_id}`}>Bill {t.bill_no}</Link> : t.no_bill ? <span className="muted small">No bill </span> : <button className={t.to_bill ? "primary" : "link"} onClick={() => navigate(`/bills/new?task=${t.id}&client_id=${t.client_id}`)}>Make the bill</button>}
                  <button className="link" onClick={() => setMoving({ t })}>Update</button>
                  <button className="link" onClick={() => setEditing(t)}>Edit</button>
                </td>
              </tr>
            ))}
            {list.data && !items.length && <tr><td colSpan={5} className="empty-cell">{show === "to_bill" ? "All finished work has been billed." : "Nothing here. Press Add work."}</td></tr>}
          </tbody>
        </table></div>
      </div>
      <TaskSheet people={activePeople(people.data?.items)} task={editing} docs={docs.data?.items ?? []} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); list.reload(); }} onDocs={docs.reload} />
      <ProgressSheet task={moving?.t ?? null} start={moving?.to} people={activePeople(people.data?.items)} save={(id, body) => api(`/work/${id}/progress`, { method: "PUT", body })} onClose={() => setMoving(null)} onDone={(m) => { setMoving(null); setNotice(m); list.reload(); }} />
      <AskSheet task={asking} onClose={() => setAsking(null)} onDone={(m) => { setAsking(null); setNotice(m); list.reload(); }} />
      <DocsSheet open={managing} docs={docs.data?.items ?? []} onClose={() => { setManaging(false); list.reload(); }} onChanged={docs.reload} />
    </>
  );
}

function TaskSheet({ people, task, docs, onClose, onDone, onDocs }: { people: Person[]; task: Task | "new" | null; docs: DocType[]; onClose: () => void; onDone: (m: string) => void; onDocs: () => void }) {
  const old = task !== null && task !== "new" ? task : null;
  const kinds = useLoad(() => (task === "new" ? api<{ items: Kind[] }>("/work/kinds") : Promise.resolve({ items: [] })), `kinds|${task === "new"}`);
  const [clients, setClients] = useState<Picked[]>([]);
  const [form, setForm] = useState({ title: "", fy: "", due: "", notes: "", no_bill: false, person: "" });
  const [chosen, setChosen] = useState<number[]>([]);
  const [extra, setExtra] = useState({ name: "", shared: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const now = fyStartOf(todayISO())!;
  useEffect(() => {
    if (task === null) return;
    setError("");
    setClients([]);
    setForm(old ? { title: old.title, fy: old.fy_start === null ? "" : String(old.fy_start), due: old.due_on ?? "", notes: old.notes ?? "", no_bill: old.no_bill, person: old.person_id ? String(old.person_id) : "" } : { title: "", fy: String(now - 1), due: "", notes: "", no_bill: false, person: "" });
    setChosen(old ? old.docs.map((d) => d.id) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);
  function setTitle(title: string) {
    const k = kinds.data?.items.find((x) => x.title.toLowerCase() === title.trim().toLowerCase());
    setForm((f) => ({ ...f, title, ...(k ? { no_bill: k.no_bill } : {}) }));
    if (k && !chosen.length) setChosen(k.docs);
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
    const body = { title: form.title, fy_start: form.fy ? Number(form.fy) : null, due_on: form.due || null, notes: form.notes, no_bill: form.no_bill, docs: chosen, person_id: form.person ? Number(form.person) : null };
    try {
      if (old) await api(`/work/${old.id}`, { method: "PUT", body: { ...body, status: old.status } });
      else await api("/work", { method: "POST", body: { ...body, client_ids: clients.map((c) => c.id) } });
      onDone(old ? "Saved." : `${form.title.trim()} added for ${clients.length === 1 ? clients[0].name : `${clients.length} clients`}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const remove = async () => { if (old && window.confirm(`Remove “${old.title}” for ${old.client_name}?`)) try { await api(`/work/${old.id}`, { method: "DELETE" }); onDone("Removed."); } catch (e) { setError((e as Error).message); } };
  const shown = docs.filter((d) => d.is_active || chosen.includes(d.id));
  const box = (d: DocType) => <label key={d.id} className="check"><input type="checkbox" checked={chosen.includes(d.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, d.id] : chosen.filter((x) => x !== d.id))} /> {d.name}</label>;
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
        <div className="field"><label htmlFor="w-who">Who does it</label><select id="w-who" value={form.person} onChange={(e) => setForm({ ...form, person: e.target.value })}><option value="">Whoever handles the client</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      </div>
      <div className="section-label" style={{ marginTop: "1rem" }}>Documents needed</div>
      <div className="small muted">Once for the client, ticked on all their work</div>
      <div className="checks">{shown.filter((d) => d.shared).map(box)}</div>
      <div className="small muted" style={{ marginTop: "0.6rem" }}>Afresh for each piece of work</div>
      <div className="checks">{shown.filter((d) => !d.shared).map(box)}</div>
      <div className="row" style={{ marginTop: "0.6rem", flexWrap: "wrap", gap: "0.5rem" }}>
        <input aria-label="Another document" placeholder="Another document" style={{ maxWidth: "15rem" }} maxLength={120} value={extra.name} onChange={(e) => setExtra({ ...extra, name: e.target.value })} />
        <label className="check"><input type="checkbox" checked={extra.shared} onChange={(e) => setExtra({ ...extra, shared: e.target.checked })} /> same one for all work</label>
        <button type="button" disabled={!extra.name.trim()} onClick={addDoc}>Add to the list</button>
      </div>
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="w-notes">Notes (optional)</label><textarea id="w-notes" rows={2} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
      <label className="check"><input type="checkbox" checked={form.no_bill} onChange={(e) => setForm({ ...form, no_bill: e.target.checked })} /> No separate bill (covered by another fee, or free)</label>
      {old && <button type="button" className="link danger" style={{ paddingLeft: 0 }} onClick={remove}>Remove this work</button>}
    </Sheet>
  );
}

function AskSheet({ task, onClose, onDone }: { task: Task | null; onClose: () => void; onDone: (m: string) => void }) {
  const [m, setM] = useState<{ message: string; phone: string | null; email: string | null; mail_ready: boolean } | null>(null);
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const org = useLoad(() => api<Settings>("/settings"), "org");
  useEffect(() => {
    setM(null);
    setError("");
    if (task) api<NonNullable<typeof m>>(`/work/${task.id}/ask`).then((r) => { setM(r); setTo(r.email ?? ""); }).catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);
  const number = m ? whatsappNumber(m.phone, org.data?.default_country_code ?? "91") : null;
  const post = (body: object) => api(`/work/${task!.id}/ask`, { method: "POST", body });
  async function email() {
    setBusy(true);
    setError("");
    try { await post({ channel: "email", to, message: m!.message }); onDone(`Email sent to ${to}.`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={task !== null} title="Ask for documents" subtitle={task?.client_name} onClose={onClose} onSubmit={email} submitLabel="Send email" busy={busy} submitDisabled={!m || !m.mail_ready || !to.trim()}>
      {error && <Message kind="error">{error}</Message>}
      {m && (
        <>
          <div className="field"><label htmlFor="ask-text">Message</label><textarea id="ask-text" rows={12} maxLength={4000} value={m.message} onChange={(e) => setM({ ...m, message: e.target.value })} /></div>
          <div className="field" style={{ marginTop: "0.7rem" }}><label htmlFor="ask-to">Email</label><input id="ask-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />{!m.mail_ready && <div className="hint">Email is not set up yet (Settings, Email).</div>}</div>
          <div style={{ marginTop: "0.8rem" }}>
            {number ? <a className="btn" href={`https://wa.me/${number}?text=${encodeURIComponent(m.message)}`} target="_blank" rel="noreferrer" onClick={() => void post({ channel: "whatsapp", message: m.message }).then(() => onDone("WhatsApp opened. Press send there."))}>Open in WhatsApp</a> : <span className="muted small">No mobile number saved for WhatsApp.</span>}
          </div>
        </>
      )}
    </Sheet>
  );
}

function DocsSheet({ open, docs, onClose, onChanged }: { open: boolean; docs: DocType[]; onClose: () => void; onChanged: () => void }) {
  const [error, setError] = useState("");
  const save = (d: DocType, p: Partial<DocType>) => { const n = { ...d, ...p }; setError(""); api(`/doc-types/${d.id}`, { method: "PUT", body: { name: n.name, shared: n.shared, is_active: n.is_active } }).then(onChanged).catch((e: Error) => setError(e.message)); };
  return (
    <Sheet open={open} wide title="Documents list" subtitle="Choose which documents are received once for the client, and which are needed afresh for each piece of work." onClose={onClose} onSubmit={onClose} submitLabel="Done">
      {error && <Message kind="error">{error}</Message>}
      <table>
        <thead><tr><th>Document</th><th>Once received</th><th>Offer it for new work</th></tr></thead>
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
