import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import Icon from "../components/Icon";
import Message from "../components/Message";
import { useList } from "../components/Pager";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { NoteList, NoteSheet, ProgressSheet } from "../components/WorkParts";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import Computers from "./Computers";
import Deadlines, { NextDates } from "./Deadlines";
import CameSheet from "../components/CameSheet";
import Glide from "../components/Glide";
import { Figures, More, Row, Rows } from "../components/Rows";
import TodayVisits from "../components/TodayVisits";
import { named, phoneText } from "../people";
import { useKept } from "../trail";
import { STATUS_WORDS, STEP_TONE, dueText, workName, type Note, type Task, type Visits } from "../work";

const TABS = [["today", "Order for today"], ["notes", "Notes"], ["dates", "Dates of law"], ["checks", "To put right"], ["regular", "Regular work"], ["computers", "Computers"]] as const;
/** Running the office: what is done first today, legal dates, notes to staff, wrong and double data, and work that comes back. */
export default function Office() {
  const [params] = useSearchParams();
  const admin = useAuth().user?.role === "admin";
  const asked = params.get("tab") ?? "today";
  const tab = asked === "deadlines" ? "dates" : asked;
  const [came, setCame] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [tick, setTick] = useState(0);
  const saved = (m: string) => { setNotice(m); setCame(false); setAdding(false); setTick((n) => n + 1); };
  return (
    <>
      <PageHeader title="Office" subtitle={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>
        <button onClick={() => setAdding(true)}>Note to staff</button>
        <button className="primary" onClick={() => setCame(true)}>Someone came in</button>
      </PageHeader>
      <nav className="report-tabs no-print" aria-label="Office"><Glide chosen=".active" />{TABS.filter(([k]) => k !== "computers" || admin).map(([k, l]) => <Link key={k} to={k === "today" ? "/office" : `/office?tab=${k}`} replace className={tab === k ? "active" : ""} aria-current={tab === k ? "page" : undefined}>{l}</Link>)}</nav>
      {notice && <Message kind="notice">{notice}</Message>}
      {tab === "dates" ? <Deadlines /> : tab === "checks" ? <Checks /> : tab === "regular" ? <RegularWork /> : tab === "notes" ? <Notes key={tick} /> : tab === "computers" && admin ? <Computers /> : <Today key={tick} />}
      <CameSheet open={came} onClose={() => setCame(false)} onDone={(m) => saved(m)} />
      <NoteSheet open={adding} client={null} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setAdding(false)} onDone={saved} />
    </>
  );
}
/** Every client, for choosing several at once. */
const useClients = () => useLoad(() => api<{ items: { id: number; name: string; group_name: string | null }[] }>("/office/clients"), "office-clients");

// ---- Today
/**
 * What is done first. People who are waiting come first, then what is late or due, then what was promised for today; longer
 * visits are kept for their own hours, so nobody is sent away and the day's work is not pushed aside.
 */
const VIEWS: [string, string, (t: Task, today: string) => boolean][] = [
  ["all", "All open work", () => true],
  ["late", "Late", (t) => t.late],
  ["client", "Waiting for client", (t) => t.status === "client"],
  ["dept", "Waiting for tax department", (t) => t.status === "dept"],
  ["stale", "Not touched for a week", (t) => t.stale],
];
function Today() {
  const { data, error, reload } = useLoad(() => api<{ today: string; items: Task[] }>("/office/today"), "today", true);
  const visits = useLoad(() => api<Visits>("/visits"), "visits", true);
  const [view, setView] = useKept("list", "all");
  const [work, setWork] = useState<Task | null>(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const today = data?.today ?? "", all = data?.items ?? [];
  const first = all.filter((t) => t.late || t.due_on === today);
  const promised = all.filter((t) => !first.includes(t) && t.next_on !== null && t.next_on <= today);
  const [, label, fits] = VIEWS.find(([k]) => k === view) ?? VIEWS[0];
  const items = all.filter((t) => fits(t, today));
  const [firstNow, firstPager] = useList(first), [promisedNow, promisedPager] = useList(promised), [itemsNow, itemsPager] = useList(items);
  if (error) return <Message kind="error">{error}</Message>;
  if (!data || !visits.data) return <p className="muted">Loading…</p>;
  const v = visits.data;
  const workRow = (t: Task) => <Row key={t.id} name={t.client_name} a={named(t)} b={[workName(t), t.next_step].filter(Boolean).join(". Next: ")} c={t.due_on ? dueText(t.due_on, today) : ""} tone={t.late ? "danger" : STEP_TONE[t.status]} d={STATUS_WORDS[t.status]} to={`/work/${t.id}`} act={<button type="button" className="act" onClick={() => setWork(t)}>Update</button>} />;
  return (
    <>
      {notice && <Message kind="notice">{notice}</Message>}
      {problem && <Message kind="error">{problem}</Message>}
      <div className="no-print"><NextDates /></div>
      <div className="cols">
        <div>
          <div className="no-print">
            {(v.waiting.length > 0 || v.today_later.length > 0 || v.done.length > 0) && <TodayVisits v={{ ...v, coming: [] }} title="First, whoever is here" onChanged={visits.reload} onError={setProblem} />}
            <Rows title="Late, or due today" side={`${first.length}`} cw="108px" dw="196px" empty={!first.length} none="Nothing is late, and nothing is due today." foot={firstPager}>{firstNow.map(workRow)}</Rows>
            <Rows title="Promised for today" side={`${promised.length}`} cw="108px" dw="196px" empty={!promised.length} none="No next step falls on today." foot={promisedPager}>{promisedNow.map(workRow)}</Rows>
          </div>
          <div className="card flush print-list">
            <div className="filters no-print"><strong>{label}, {items.length}</strong><span className="spacer" /><select aria-label="Which work" value={view} onChange={(e) => setView(e.target.value)}>{VIEWS.map(([k, l, f]) => <option key={k} value={k}>{l} ({data.items.filter((t) => f(t, today)).length})</option>)}</select><button onClick={() => window.print()} disabled={!items.length}><Icon name="print" />Print the list</button></div>
            <h2 className="print-only">{label}, {formatDate(today)}</h2>
            <div className="table-wrap"><table>
              <thead><tr><th style={{ width: "36%" }}>Client and work</th><th>How it stands</th><th className="print-only" style={{ width: "30%" }}>Remarks</th><th className="no-print" /></tr></thead>
              <tbody>
                {itemsNow.map((t) => (
                  <tr key={t.id}>
                    <td><Link to={`/clients/${t.client_id}`}><strong style={{ fontWeight: 600 }}>{named(t)}</strong></Link>{t.client_phone && <span className="muted small nowrap"> {phoneText(t.client_phone)}</span>}<div>{workName(t)}</div></td>
                    <td>{t.line}{t.stale && <div className="tone-danger small no-print">Not touched for {t.days_quiet} days</div>}</td><td className="print-only" />
                    <td className="right no-print"><button className="link" onClick={() => setWork(t)}>Update</button></td>
                  </tr>
                ))}
                {!items.length && <tr><td colSpan={4} className="empty-cell">{view === "all" ? "No open work. Add it under Work, or set up regular work." : "None."}</td></tr>}
              </tbody>
            </table></div>
            {itemsPager}
          </div>
        </div>
        <div className="side no-print">
          <Figures items={[{ k: "Waiting here", v: v.waiting.length }, { k: `Coming, ${v.hours_text}`, v: v.today_later.length }, { k: "Late", v: data.items.filter((t) => t.late).length, bad: data.items.some((t) => t.late), to: "/work?show=late" }]} />
          <More items={[{ icon: "door", text: "Hours for people who come in", to: "/settings?open=visits" }, { icon: "note", text: "Notes to staff", to: "/office?tab=notes" }, { icon: "cal", text: "Dates of law", to: "/office?tab=dates" }, { icon: "again", text: "Regular work", to: "/office?tab=regular" }]} />
        </div>
      </div>
      <ProgressSheet task={work} save={(id, body) => api(`/work/${id}/progress`, { method: "PUT", body })} onClose={() => setWork(null)} onDone={(m) => { setWork(null); setNotice(m); reload(); }} />
    </>
  );
}

// ---- Notes
function Notes() {
  const [show, setShow] = useState<"open" | "done">("open");
  const { data, error, reload } = useLoad(() => api<{ items: Note[] }>(`/office/notes${show === "done" ? "?show=done" : ""}`), `notes|${show}`, true);
  const [closing, setClosing] = useState<Note | null>(null);
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const close = (n: Note, words: string) => api(`/office/notes/${n.id}/done`, { method: "POST", body: { answer: words || null } }).then(() => { setClosing(null); setNotice("Note done."); reload(); }).catch((e: Error) => setProblem(e.message));
  return (
    <>
      {(error || problem) && <Message kind="error">{error || problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <section className="card">
        <div className="side-head"><h2>Notes to staff</h2><Segmented label="Show" value={show} onChange={setShow} options={[{ value: "open", label: "To do" }, { value: "done", label: "Done" }]} /></div>
        {data && <NoteList notes={data.items} showClient onDone={(n) => { setAnswer(""); setClosing(n); }} />}
        {data && !data.items.length && <p className="muted" style={{ margin: "0.6rem 0 0" }}>{show === "open" ? "No open notes." : "Nothing done yet."}</p>}
      </section>
      <Sheet open={closing !== null} title="Note done" subtitle={closing?.text} onClose={() => setClosing(null)} onSubmit={() => closing && void close(closing, answer.trim())} submitLabel="Done">
        <div className="field"><label htmlFor="n-ans">What came of it? (optional)</label><input id="n-ans" autoFocus maxLength={500} placeholder="e.g. Sales register received" value={answer} onChange={(e) => setAnswer(e.target.value)} /></div>
      </Sheet>
    </>
  );
}

// ---- Checks
interface Check { id: string; title: string; why: string; serious: boolean; count: number; items: { key: string | null; client_ids: number[]; text: string }[] }
function Checks() {
  const checks = useLoad(() => api<{ items: Check[] }>("/office/checks"), "checks");
  const [error, setError] = useState("");
  const act = (p: Promise<unknown>) => { setError(""); p.then(() => { checks.reload(); }).catch((e: Error) => setError(e.message)); };
  const found = checks.data?.items.filter((c) => c.count > 0) ?? [];
  const clean = checks.data?.items.filter((c) => c.count === 0) ?? [];
  return (
    <>
      {(error || checks.error) && <Message kind="error">{error || checks.error}</Message>}
      {found.map((c) => (
        <details key={c.id} className="card check-card" open={c.serious && c.count <= 10}>
          <summary><span className="grow"><strong>{c.title}</strong><span className="muted small">{c.why}</span></span><span className={`badge ${c.serious ? "danger" : "warn"}`}>{c.count}</span></summary>
          <ul className="list">{c.items.map((i, n) => (
            <li key={n}><div className="grow">{i.client_ids.length > 1 ? i.client_ids.map((id, k) => <span key={id}>{k > 0 && " and "}<Link to={`/clients/${id}`}>{i.text.split(" and ").length === i.client_ids.length ? i.text.split(" and ")[k] : `client ${id}`}</Link></span>) : <Link to={`/clients/${i.client_ids[0]}`}>{i.text}</Link>}</div>
              {i.key && <button className="link" onClick={() => act(api("/office/checks/ok", { method: "POST", body: { key: i.key } }))}>This is right</button>}</li>
          ))}</ul>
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
      <p className="section-foot">Choose a legal deadline and the dates follow it, also when it is extended under Dates of law. For anything else, type the day yourself.</p>
      <RegularSheet r={editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); reload(); }} />
    </>
  );
}
export interface Preset { deadline_id: number; title: string; period: string }
export function RegularSheet({ r, preset, onClose, onDone }: { r: Regular | "new" | null; preset?: Preset | null; onClose: () => void; onDone: (m: string) => void }) {
  const old = r !== null && r !== "new" ? r : null;
  const clients = useClients();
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
  const shown = (clients.data?.items ?? []).filter((c) => `${c.name} ${c.group_name ?? ""}`.toLowerCase().includes(text.toLowerCase()));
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
      <div className="section-label" style={{ paddingLeft: 0, marginTop: "1rem" }}>Papers needed each time</div>
      <div className="checks">{docs.data?.items.filter((d) => d.is_active || need.includes(d.id)).map((d) => <label key={d.id} className="check"><input type="checkbox" checked={need.includes(d.id)} onChange={(e) => setNeed(flip(need, d.id, e.target.checked))} /> {d.name}</label>)}</div>
      <label className="check" style={{ marginTop: "0.8rem" }}><input type="checkbox" checked={f.no_bill} onChange={(e) => setF({ ...f, no_bill: e.target.checked })} /> No separate bill (covered by another fee)</label>
      {old && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Keep adding this work</label>}
    </Sheet>
  );
}
