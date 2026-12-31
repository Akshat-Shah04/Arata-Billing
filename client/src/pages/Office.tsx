import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { NoteList, NoteSheet, ProgressSheet, WorkBadges, activePeople } from "../components/WorkParts";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import Deadlines, { NextDates } from "./Deadlines";
import { workName, type Note, type Person, type Task } from "../work";

const TABS = [["today", "Today"], ["deadlines", "Deadlines"], ["notes", "Notes"], ["checks", "Checks"], ["regular", "Regular work"], ["people", "People"]] as const;
/** Running the office: who has what today, notes to staff, wrong and double data, work that comes back, and who handles whom. */
export default function Office() {
  const [params] = useSearchParams();
  const tab = params.get("tab") ?? "today";
  return (
    <>
      <PageHeader title="Office" subtitle="Who has what in hand, and whether the data is right." />
      <nav className="report-tabs no-print" aria-label="Office">{TABS.map(([k, l]) => <Link key={k} to={k === "today" ? "/office" : `/office?tab=${k}`} className={tab === k ? "active" : ""} aria-current={tab === k ? "page" : undefined}>{l}</Link>)}</nav>
      {tab === "deadlines" ? <Deadlines /> : tab === "notes" ? <Notes /> : tab === "checks" ? <Checks /> : tab === "regular" ? <RegularWork /> : tab === "people" ? <People /> : <Today />}
    </>
  );
}
const usePeople = () => useLoad(() => api<{ items: Person[]; clients: { id: number; name: string; person_id: number | null; group_name: string | null }[] }>("/office/people"), "people");

// ---- Today
interface Load extends Person { open: number; late: number; today: number; stale: number; notes: number }
function Today() {
  const { data, error, reload } = useLoad(() => api<{ today: string; items: Task[]; notes: Note[]; people: Load[] }>("/office/today"), "today");
  const [who, setWho] = useState<number | null>(null);
  const [work, setWork] = useState<Task | null>(null);
  const [notice, setNotice] = useState("");
  if (error) return <Message kind="error">{error}</Message>;
  if (!data) return <p className="muted">Loading…</p>;
  const items = who === null ? data.items : data.items.filter((t) => (who === 0 ? t.doer_id === null : t.doer_id === who));
  const nobody = data.items.filter((t) => t.doer_id === null).length;
  const name = who === null ? "" : who === 0 ? ", nobody yet" : `, ${data.people.find((p) => p.id === who)?.name}`;
  const say = (p: Load) => [p.late && `${p.late} late`, p.today && `${p.today} for today`, p.stale && `${p.stale} not touched`, p.notes && `${p.notes} ${p.notes === 1 ? "note" : "notes"}`].filter(Boolean).join(", ");
  return (
    <>
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="tiles no-print">
        {data.people.map((p) => (
          <button key={p.id} className={`tile${p.late || p.stale ? " alert" : ""}`} aria-pressed={who === p.id} onClick={() => setWho(who === p.id ? null : p.id)}>
            <span className="tile-label">{p.name}{p.away && <span className="badge warn">Away{p.cover_name ? `, ${p.cover_name} covers` : ""}</span>}</span>
            <span className="tile-value">{p.open} open</span><span className="tile-sub">{say(p) || "Nothing late"}</span>
          </button>
        ))}
        {nobody > 0 && <button className="tile alert" aria-pressed={who === 0} onClick={() => setWho(who === 0 ? null : 0)}><span className="tile-label">Nobody yet</span><span className="tile-value">{nobody} open</span><span className="tile-sub">Choose who does them</span></button>}
      </div>
      <div className="card flush print-list">
        <div className="filters no-print"><strong>{items.length} open{name}</strong><span className="spacer" style={{ flex: 1 }} />{who !== null && <button className="link" onClick={() => setWho(null)}>Show everyone</button>}<button onClick={() => window.print()} disabled={!items.length}><Icon name="print" />Print the list</button></div>
        <h2 className="print-only">Pending work{name}, {formatDate(data.today)}</h2>
        <NextDates />
        <div className="table-wrap"><table>
          <thead><tr><th>Client and work</th><th>How it stands</th><th className="nowrap">Who</th><th className="print-only" style={{ width: "26%" }}>Remarks</th><th className="no-print" /></tr></thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id}>
                <td><Link to={`/clients/${t.client_id}`}><strong style={{ fontWeight: 600 }}>{t.client_name}</strong></Link>{t.client_phone && <span className="muted small nowrap"> {t.client_phone}</span>}<div>{workName(t)}</div></td>
                <td>{t.line}<div className="no-print" style={{ marginTop: "0.25rem" }}><WorkBadges t={t} /></div></td><td className="who">{t.doer_name ?? <span className="away">Nobody</span>}</td><td className="print-only" />
                <td className="right no-print"><button className="link" onClick={() => setWork(t)}>Update</button></td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={5} className="empty-cell">No open work. Add it under Work, or set up Regular work.</td></tr>}
          </tbody>
        </table></div>
      </div>
      <ProgressSheet task={work} people={activePeople(data.people)} save={(id, body) => api(`/work/${id}/progress`, { method: "PUT", body })} onClose={() => setWork(null)} onDone={(m) => { setWork(null); setNotice(m); reload(); }} />
    </>
  );
}

// ---- Notes
function Notes() {
  const [show, setShow] = useState<"open" | "done">("open");
  const { data, error, reload } = useLoad(() => api<{ items: Note[] }>(`/office/notes${show === "done" ? "?show=done" : ""}`), `notes|${show}`);
  const people = usePeople();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  return (
    <>
      {(error || problem) && <Message kind="error">{error || problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="card">
        <div className="row between" style={{ marginBottom: "0.5rem" }}><Segmented label="Show" value={show} onChange={setShow} options={[{ value: "open", label: "To do" }, { value: "done", label: "Done" }]} /><button className="primary" onClick={() => setAdding(true)}><Icon name="plus" />Note to staff</button></div>
        {data && <NoteList notes={data.items} showClient onDone={(n) => api(`/office/notes/${n.id}/done`, { method: "POST", body: {} }).then(() => { setNotice("Note done."); reload(); }).catch((e: Error) => setProblem(e.message))} />}
        {data && !data.items.length && <p className="muted" style={{ margin: "0.8rem 0 0" }}>{show === "open" ? "No open notes. To write one about a client, find the client under Status." : "Nothing done yet."}</p>}
      </div>
      <NoteSheet open={adding} client={null} people={activePeople(people.data?.items)} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); setNotice(m); reload(); }} />
    </>
  );
}

// ---- Checks
interface Check { id: string; title: string; why: string; serious: boolean; count: number; items: { key: string | null; client_ids: number[]; text: string }[] }
function Checks() {
  const checks = useLoad(() => api<{ items: Check[] }>("/office/checks"), "checks");
  const proof = useLoad(() => api<{ items: Task[] }>("/office/proof"), "proof");
  const [error, setError] = useState("");
  const act = (p: Promise<unknown>) => { setError(""); p.then(() => { checks.reload(); proof.reload(); }).catch((e: Error) => setError(e.message)); };
  const found = checks.data?.items.filter((c) => c.count > 0) ?? [];
  const clean = checks.data?.items.filter((c) => c.count === 0) ?? [];
  return (
    <>
      {(error || checks.error || proof.error) && <Message kind="error">{error || checks.error || proof.error}</Message>}
      <section className="card">
        <h2>Five to check this week</h2><p className="muted small">Finished work of the last 30 days, picked by chance. Ask to see the acknowledgement or the client&apos;s paper for each.</p>
        <ul className="list">{proof.data?.items.map((t) => (
          <li key={t.id}><div className="grow"><div className="title">{t.client_name}: {workName(t)}</div><div className="meta">{t.line} {t.doer_name}</div></div>
            {t.checked_on ? <span className="badge ok">Proof seen</span> : <span className="nowrap"><button onClick={() => act(api(`/office/proof/${t.id}`, { method: "POST", body: { right: true } }))}>Proof seen</button> <button className="danger" onClick={() => window.confirm(`No proof for ${t.client_name}, ${workName(t)}?\n\nThe work is opened again.`) && act(api(`/office/proof/${t.id}`, { method: "POST", body: { right: false } }))}>No proof</button></span>}</li>
        ))}{proof.data && !proof.data.items.length && <li className="muted">Nothing was finished in the last 30 days.</li>}</ul>
      </section>
      {found.map((c) => (
        <details key={c.id} className="card check-card" open={c.serious && c.count <= 10}>
          <summary><span className="grow"><strong>{c.title}</strong><span className="muted small">{c.why}</span></span><span className={`badge ${c.serious ? "danger" : "warn"}`}>{c.count}</span></summary>
          <ul className="list">{c.items.map((i, n) => (
            <li key={n}><div className="grow">{i.client_ids.length > 1 ? i.client_ids.map((id, k) => <span key={id}>{k > 0 && " and "}<Link to={`/clients/${id}`}>{i.text.split(" and ").length === i.client_ids.length ? i.text.split(" and ")[k] : `client ${id}`}</Link></span>) : <Link to={`/clients/${i.client_ids[0]}`}>{i.text}</Link>}</div>
              {i.key && <button className="link" onClick={() => act(api("/office/checks/ok", { method: "POST", body: { key: i.key } }))}>This is right</button>}</li>
          ))}</ul>
          {c.id === "no_person" && <Link to="/office?tab=people">Choose who handles them</Link>}
          {c.count > c.items.length && <p className="muted small">The first {c.items.length} of {c.count}.</p>}
        </details>
      ))}
      {checks.data && <p className="section-foot">{found.length ? `Nothing found for: ${clean.map((c) => (/^[A-Z]{2}/.test(c.title) ? c.title : c.title.charAt(0).toLowerCase() + c.title.slice(1))).join(", ") || "none"}.` : "No double, wrong or missing data was found."} The checks only point things out; they change nothing.</p>}
    </>
  );
}

// ---- Regular work
interface Regular { id: number; title: string; every_months: 1 | 3 | 6 | 12; next_period: string; due_day: number; due_after: number; deadline_id: number | null; deadline_name: string | null; docs: number[]; no_bill: boolean; is_active: boolean; clients: { id: number; name: string }[]; period: string; made_on: string; due_on: string }
const EVERY = { 1: "Every month", 3: "Every three months", 6: "Every six months", 12: "Every year" };
function RegularWork() {
  const { data, error, reload } = useLoad(() => api<{ items: Regular[] }>("/office/regular"), "regular");
  const [editing, setEditing] = useState<Regular | "new" | null>(null);
  const [notice, setNotice] = useState("");
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="card flush">
        <div className="filters"><span className="muted small" style={{ flex: 1 }}>Work such as a monthly return is added for all its clients by itself, when the period has ended.</span><button className="primary" onClick={() => setEditing("new")}><Icon name="plus" />Add regular work</button></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Work</th><th>Clients</th><th>Next</th><th /></tr></thead>
          <tbody>{data?.items.map((r) => (
            <tr key={r.id} className={r.is_active ? "" : "dim"}><td><strong style={{ fontWeight: 600 }}>{r.title}</strong><div className="muted small">{EVERY[r.every_months]}{r.deadline_name && `, by the legal date of ${r.deadline_name}`}</div></td><td>{r.clients.length}</td>
              <td>{r.is_active ? <>For {r.period}: added on {formatDate(r.made_on)}, due {formatDate(r.due_on)}</> : "Stopped"}</td><td className="right"><button className="link" onClick={() => setEditing(r)}>Edit</button></td></tr>
          ))}{data && !data.items.length && <tr><td colSpan={4} className="empty-cell">None yet. Start with the return most of your clients have every month.</td></tr>}</tbody>
        </table></div>
      </div>
      <p className="section-foot">Choose a legal deadline and the dates follow it, also when it is extended under Deadlines. For anything else, type the day yourself.</p>
      <RegularSheet r={editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); reload(); }} />
    </>
  );
}
export interface Preset { deadline_id: number; title: string; period: string }
export function RegularSheet({ r, preset, onClose, onDone }: { r: Regular | "new" | null; preset?: Preset | null; onClose: () => void; onDone: (m: string) => void }) {
  const old = r !== null && r !== "new" ? r : null;
  const people = usePeople();
  const docs = useLoad(() => api<{ items: { id: number; name: string; is_active: boolean }[] }>("/doc-types"), "docs");
  const legal = useLoad(() => api<{ deadlines: { id: number; area: string; name: string; every_months: number; next_period: string | null; is_active: boolean }[] }>("/office/deadlines?days=1"), "legal");
  const last = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toLocaleDateString("en-CA").slice(0, 7); };
  const [f, setF] = useState({ title: "", every: "1", from: last(), day: "", after: "1", no_bill: false, active: true, deadline: "" });
  const [chosen, setChosen] = useState<number[]>([]);
  const [need, setNeed] = useState<number[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (r === null) return;
    setError(""); setText("");
    setF(old ? { title: old.title, every: String(old.every_months), from: old.next_period.slice(0, 7), day: String(old.due_day), after: String(old.due_after), no_bill: old.no_bill, active: old.is_active, deadline: old.deadline_id ? String(old.deadline_id) : "" } : { title: preset?.title ?? "", every: "1", from: preset?.period.slice(0, 7) ?? last(), day: "", after: "1", no_bill: false, active: true, deadline: preset ? String(preset.deadline_id) : "" });
    setChosen(old ? old.clients.map((c) => c.id) : []);
    setNeed(old ? old.docs : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r]);
  async function submit() {
    setBusy(true); setError("");
    try {
      const x = await api<{ title: string; added: number }>(`/office/regular${old ? `/${old.id}` : ""}`, { method: old ? "PUT" : "POST", body: { title: f.title, every_months: Number(f.every), next_period: `${f.from}-01`, due_day: Number(f.day) || 1, due_after: Number(f.after), deadline_id: f.deadline ? Number(f.deadline) : null, docs: need, no_bill: f.no_bill, is_active: f.active, client_ids: chosen } });
      onDone(`${x.title} saved.${x.added ? ` ${x.added} pieces of work were added for periods that have ended.` : ""}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const shown = (people.data?.clients ?? []).filter((c) => `${c.name} ${c.group_name ?? ""}`.toLowerCase().includes(text.toLowerCase()));
  const flip = (l: number[], id: number, on: boolean) => (on ? [...l, id] : l.filter((x) => x !== id));
  return (
    <Sheet open={r !== null} wide title={old ? old.title : "Add regular work"} onClose={onClose} onSubmit={submit} busy={busy} submitDisabled={!f.title.trim() || (!f.day && !f.deadline) || !f.from}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field" style={{ marginBottom: "0.85rem" }}><label htmlFor="r-legal">Due by</label>
        <select id="r-legal" value={f.deadline} onChange={(e) => { const d = legal.data?.deadlines.find((x) => String(x.id) === e.target.value); setF({ ...f, deadline: e.target.value, title: d && (!f.title.trim() || legal.data!.deadlines.some((x) => x.name === f.title)) ? d.name : f.title, from: d?.next_period?.slice(0, 7) ?? f.from }); }}>
          <option value="">A day I type myself</option>{legal.data?.deadlines.filter((d) => d.is_active || String(d.id) === f.deadline).map((d) => <option key={d.id} value={d.id}>{d.area}: {d.name}</option>)}
        </select></div>
      <div className="grid">
        <div className="field"><label htmlFor="r-title">Work</label><input id="r-title" maxLength={150} placeholder="e.g. GSTR-1" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        {!f.deadline && <div className="field"><label htmlFor="r-every">How often</label><select id="r-every" value={f.every} onChange={(e) => setF({ ...f, every: e.target.value })}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>}
        <div className="field"><label htmlFor="r-from">First period starts in</label><input id="r-from" type="month" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
        {!f.deadline && <div className="field"><label htmlFor="r-day">Due on day</label><input id="r-day" type="number" min={1} max={31} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></div>}
        {!f.deadline && <div className="field"><label htmlFor="r-after">Of which month</label><select id="r-after" value={f.after} onChange={(e) => setF({ ...f, after: e.target.value })}><option value="0">The period&apos;s last month</option><option value="1">The month after the period</option>{[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => <option key={n} value={n}>{n} months after the period</option>)}</select></div>}
      </div>
      <div className="section-label" style={{ paddingLeft: 0, marginTop: "1rem" }}>Clients, {chosen.length} chosen</div>
      <div className="row" style={{ marginBottom: "0.4rem" }}><input aria-label="Find a client" placeholder="Find a client or family" style={{ maxWidth: "18rem" }} value={text} onChange={(e) => setText(e.target.value)} /><button type="button" className="link" onClick={() => setChosen([...new Set([...chosen, ...shown.map((c) => c.id)])])}>Choose all shown</button><button type="button" className="link" onClick={() => setChosen([])}>None</button></div>
      <div className="checks scroll">{shown.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => setChosen(flip(chosen, c.id, e.target.checked))} /> {c.name}</label>)}</div>
      <div className="section-label" style={{ paddingLeft: 0, marginTop: "1rem" }}>Documents needed each time</div>
      <div className="checks">{docs.data?.items.filter((d) => d.is_active || need.includes(d.id)).map((d) => <label key={d.id} className="check"><input type="checkbox" checked={need.includes(d.id)} onChange={(e) => setNeed(flip(need, d.id, e.target.checked))} /> {d.name}</label>)}</div>
      <label className="check" style={{ marginTop: "0.8rem" }}><input type="checkbox" checked={f.no_bill} onChange={(e) => setF({ ...f, no_bill: e.target.checked })} /> No separate bill (covered by another fee)</label>
      {old && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Keep adding this work</label>}
    </Sheet>
  );
}

// ---- People
function People() {
  const { app } = useAuth();
  const { data, error, reload } = usePeople();
  const [name, setName] = useState("");
  const [to, setTo] = useState("");
  const [from, setFrom] = useState("0");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const act = (p: Promise<unknown>, m = "") => { setProblem(""); setNotice(""); p.then(() => { setNotice(m); reload(); }).catch((e: Error) => setProblem(e.message)); };
  const list = data?.items ?? [];
  const here = activePeople(list);
  const shown = (data?.clients ?? []).filter((c) => (from === "all" || (c.person_id ?? 0) === Number(from)) && `${c.name} ${c.group_name ?? ""}`.toLowerCase().includes(text.toLowerCase()));
  const picked = chosen.filter((id) => shown.some((c) => c.id === id));
  const give = () => act(api(`/office/people/${to}/clients`, { method: "PUT", body: { client_ids: picked } }).then(() => setChosen([])), `${picked.length} ${picked.length === 1 ? "client" : "clients"} given to ${to === "0" ? "nobody" : here.find((p) => String(p.id) === to)?.name}.`);
  return (
    <>
      {(error || problem) && <Message kind="error">{error || problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <section className="card">
        <h2>People</h2><p className="muted small">Each client belongs to one person, and each person has someone who knows their clients on a day away.</p>
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Clients</th><th>Covered by</th><th>Staff desk</th><th /></tr></thead><tbody>
          {list.filter((p) => p.active || p.employee_id === null).map((p) => (
            <tr key={p.id} className={p.active ? "" : "dim"}><td>{p.name}{p.away && <span className="badge warn" style={{ marginLeft: "0.5rem" }}>Away today</span>}</td><td>{data!.clients.filter((c) => c.person_id === p.id).length}</td>
              <td><select aria-label={`Who covers for ${p.name}`} value={p.cover_id ?? ""} onChange={(e) => act(api(`/office/people/${p.id}`, { method: "PUT", body: { cover_id: e.target.value ? Number(e.target.value) : null, is_active: p.active } }))}><option value="">Nobody</option>{here.filter((x) => x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>
              <td>{p.employee_id === null ? <span className="muted small">Not an employee</span> : p.has_pin ? "Has a PIN" : <span className="away">No PIN yet</span>}</td>
              <td className="right">{p.employee_id === null && <button className="link" onClick={() => act(api(`/office/people/${p.id}`, { method: "PUT", body: { cover_id: p.cover_id, is_active: !p.active } }))}>{p.active ? "Take off the list" : "Put back"}</button>}</td></tr>
          ))}{data && !list.length && <tr><td colSpan={5} className="empty-cell">Add employees under Payroll, or a name below.</td></tr>}
        </tbody></table></div>
        <div className="row" style={{ marginTop: "0.8rem" }}><input aria-label="Name" placeholder="Someone who is not an employee" style={{ maxWidth: "18rem" }} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /><button disabled={!name.trim()} onClick={() => act(api("/office/people", { method: "POST", body: { name } }).then(() => setName("")), `${name.trim()} added.`)}>Add</button></div>
        {app.payroll && <p className="hint">Employees are on the list by themselves. PINs, approved computers and the staff desk are under <Link to="/payroll">Payroll</Link>, Attendance, Holidays and staff page.</p>}
      </section>
      <section className="card">
        <h2>Who handles which client</h2>
        <div className="row"><select aria-label="Whose clients" style={{ width: "auto" }} value={from} onChange={(e) => { setFrom(e.target.value); setChosen([]); }}><option value="0">Nobody&apos;s</option>{here.map((p) => <option key={p.id} value={p.id}>{p.name}&apos;s</option>)}<option value="all">All clients</option></select><input aria-label="Find a client" placeholder="Find a client or family" style={{ maxWidth: "18rem" }} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="link" onClick={() => setChosen(picked.length === shown.length ? [] : shown.map((c) => c.id))} disabled={!shown.length}>{shown.length > 0 && picked.length === shown.length ? "Choose none" : "Choose all shown"}</button></div>
        <div className="checks scroll" style={{ margin: "0.6rem 0" }}>{shown.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} /> {c.name}</label>)}{data && !shown.length && <span className="muted">{from === "0" && !text ? "Every client has someone." : "None."}</span>}</div>
        <div className="row"><span>Give {picked.length} to</span><select aria-label="Give to" style={{ width: "auto" }} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{here.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="0">Nobody</option></select><button className="primary" disabled={!picked.length || !to} onClick={give}>Give</button></div>
      </section>
    </>
  );
}
