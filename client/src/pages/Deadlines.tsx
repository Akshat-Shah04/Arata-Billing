import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, downloadFile } from "../api";
import Icon, { type IconName } from "../components/Icon";
import { Avatar } from "../components/Rows";
import Message from "../components/Message";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { formatDate, todayISO } from "../money";
import { RegularSheet, type Preset } from "./Office";

export interface Coming { deadline_id: number; area: string; name: string; who: string | null; period: string; period_name: string; due_on: string; usual_on: string; note: string | null; total: number; done: number; open: { id: number; name: string }[]; later: number }
interface Deadline { id: number; area: string; name: string; who: string | null; every_months: 1 | 3 | 6 | 12; start_month: number; due_day: number; due_after: number; checked_on: string; is_active: boolean; clients: number; next_period: string | null }
interface Calendar { today: string; deadlines: Deadline[]; items: Coming[] }
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const weekday = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long" });
const away = (n: number) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 0 ? `${-n} ${n === -1 ? "day" : "days"} ago` : `in ${n} days`);

const MARKS: [RegExp, IconName][] = [[/audit/i, "shield"], [/advance tax/i, "rupee"], [/challan|payment|deposit|pmt/i, "payment"], [/26q|24q|27q|26qb|tds|tcs/i, "percent"], [/gstr-?9|annual/i, "book"], [/gstr-?3b|cmp/i, "sheet"], [/gst/i, "bills"], [/itr|return of income|income.?tax/i, "filed"], [/dir|mgt|aoc|roc|llp|compan|form 8|form 11/i, "firm"], [/pf|esi|provident|professional tax|payroll/i, "payroll"]];
export const dateIcon = (name: string): IconName => MARKS.find(([re]) => re.test(name))?.[1] ?? "cal";

/** One line of what comes next, for the top of the morning list. */
export function NextDates() {
  const { data } = useLoad(() => api<Calendar>("/office/deadlines?days=15"), "next-dates");
  const items = (data?.items ?? []).filter((x) => x.due_on >= data!.today);
  if (!items.length) return null;
  return <div className="card next-dates"><strong>Coming due dates: </strong>{items.map((x, i) => <span key={`${x.deadline_id}${x.period}`}>{i > 0 && " · "}<span className="nowrap">{formatDate(x.due_on)}</span> {x.name}{x.open.length > 0 && <strong> ({x.open.length} open)</strong>}</span>)} <Link className="no-print" to="/office?tab=dates">All dates</Link></div>;
}

/** GST, income tax, TDS and other legal dates, whose work is still open on each, and extensions. */
export default function Deadlines() {
  const [span, setSpan] = useState("60");
  const [area, setArea] = useState("");
  const [mine, setMine] = useState(false);
  const { data, error, reload } = useLoad(() => api<Calendar>(`/office/deadlines?days=${span}`), `deadlines|${span}`);
  const [moving, setMoving] = useState<Coming | null>(null);
  const [clients, setClients] = useState<Preset | null>(null);
  const [listing, setListing] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const done = (m: string) => { setNotice(m); setProblem(""); setMoving(null); setClients(null); reload(); };
  if (error) return <Message kind="error">{error}</Message>;
  if (!data) return <p className="muted">Loading…</p>;
  const checked = data.deadlines.map((d) => d.checked_on).sort()[0];
  const old = checked && days(checked, data.today) > 60;
  const items = data.items.filter((x) => (!area || x.area === area) && (!mine || x.total + x.later > 0));
  return (
    <>
      {problem && <Message kind="error">{problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      {old && <Message kind="warn">These dates were last compared with the GST and income tax portals on {formatDate(checked)}. <button className="link" onClick={() => setListing(true)}>Look at them again</button></Message>}
      <div className="card flush">
        <div className="filters">
          <select aria-label="Law" value={area} onChange={(e) => setArea(e.target.value)}><option value="">All laws</option>{[...new Set(data.deadlines.map((d) => d.area))].map((a) => <option key={a}>{a}</option>)}</select>
          <select aria-label="How far ahead" value={span} onChange={(e) => setSpan(e.target.value)}><option value="30">Next 30 days</option><option value="60">Next 60 days</option><option value="180">Next 6 months</option><option value="365">Next 12 months</option></select>
          <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only with clients</label><span style={{ flex: 1 }} />
          <button onClick={() => setListing(true)}>Edit the dates</button>
          <button onClick={() => downloadFile("/office/deadlines.ics", "due-dates.ics").then(() => setNotice("Open the file on the phone, or import it in Google Calendar. It has the next 12 months, with a reminder two days before each date.")).catch((e: Error) => setProblem(e.message))}><Icon name="download" />For the phone&apos;s calendar</button>
        </div>
        <ul className="dates">
          {items.map((x) => {
            const n = days(data.today, x.due_on);
            return (
              <li key={`${x.deadline_id}${x.period}`} className={n < 0 && !x.open.length ? "past" : ""}>
                <Avatar icon={dateIcon(`${x.area} ${x.name}`)} /><div className="date-box"><strong>{formatDate(x.due_on)}</strong><span className={x.open.length > 0 && n <= 3 ? "away" : "muted"}>{weekday(x.due_on)}, {away(n)}</span></div>
                <div className="grow"><strong>{x.name}</strong> <span className="badge neutral">{x.area}</span><div>{x.period_name}</div>
                  {x.who && <div className="muted small">{x.who}</div>}
                  {x.due_on !== x.usual_on && <div className="small"><span className="badge ok">Moved</span> from {formatDate(x.usual_on)}{x.note && `. ${x.note}`}</div>}
                  {x.total > 0 && (x.open.length ? <details className="open-clients"><summary>{x.done} of {x.total} done, {x.open.length} open</summary>{x.open.map((c, i) => <span key={c.id}>{i > 0 && ", "}<Link to={`/clients/${c.id}`}>{c.name}</Link></span>)}</details> : <div className="small"><span className="badge ok">All {x.total} done</span></div>)}
                  {x.later > 0 && <div className="muted small">{x.later} {x.later === 1 ? "client" : "clients"}. The work is added when its time comes.</div>}
                </div>
                <div className="nowrap"><button className="link" onClick={() => { setNotice(""); setMoving(x); }}>Move the date</button>{x.total + x.later === 0 && <button className="link" onClick={() => { setNotice(""); setClients({ deadline_id: x.deadline_id, title: x.name, period: x.period }); }}>Add clients</button>}</div>
              </li>
            );
          })}
          {!items.length && <li className="muted">{mine ? "No dates with clients yet. Press Add clients beside a date." : "No dates."}</li>}
        </ul>
      </div>
      <p className="section-foot">Legal dates as looked up on {formatDate(checked)}. The software does not learn of extensions by itself: when one is announced, press Move the date, and all open work for it moves too. A date on a Sunday is not shifted.</p>
      <MoveSheet x={moving} onClose={() => setMoving(null)} onDone={done} />
      <RegularSheet r={clients ? "new" : null} preset={clients} onClose={() => setClients(null)} onDone={done} />
      <ListSheet open={listing} list={data.deadlines} onClose={() => { setListing(false); reload(); }} reload={reload} />
    </>
  );
}

function MoveSheet({ x, onClose, onDone }: { x: Coming | null; onClose: () => void; onDone: (m: string) => void }) {
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (x) { setDue(x.due_on); setNote(x.note ?? ""); setError(""); } }, [x]);
  async function save(to: string | null) {
    setBusy(true); setError("");
    try {
      const r = await api<{ due_on: string; changed: number }>(`/office/deadlines/${x!.deadline_id}/date`, { method: "PUT", body: { period: x!.period, due_on: to, note: to ? note : null } });
      onDone(`${x!.name}, ${x!.period_name}: due ${formatDate(r.due_on)}.${r.changed ? ` ${r.changed} open ${r.changed === 1 ? "piece" : "pieces"} of work moved too.` : ""}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={x !== null} title={x ? `${x.name}, ${x.period_name}` : ""} subtitle={x ? `Usually due ${formatDate(x.usual_on)}` : undefined} onClose={onClose} onSubmit={() => save(due)} busy={busy} submitDisabled={!due}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="v-due">New due date</label><input id="v-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></div>
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="v-note">Notification or circular number</label><input id="v-note" maxLength={200} placeholder="So that anyone can look it up" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <p className="hint">Change it only from the official notification, not from a news message. All open work for this date moves with it.</p>
      {x && x.due_on !== x.usual_on && <button type="button" className="link" onClick={() => save(null)}>Back to {formatDate(x.usual_on)}</button>}
    </Sheet>
  );
}

const EVERY = { 1: "Every month", 3: "Every quarter", 6: "Every half year", 12: "Every year" };
const after = (n: number) => (n === 0 ? "in the period's last month" : n === 1 ? "of the next month" : `of the ${n}${n === 2 ? "nd" : n === 3 ? "rd" : "th"} month after`);
/** The dates themselves: switch off what the office does not need, correct one after a change of law, or add one. */
function ListSheet({ open, list, onClose, reload }: { open: boolean; list: Deadline[]; onClose: () => void; reload: () => void }) {
  const empty = { id: 0, area: "GST", name: "", who: "", every: "12", day: "", after: "1", active: true };
  const [f, setF] = useState<typeof empty | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setF(null); setError(""); } }, [open]);
  const act = (p: Promise<unknown>) => { setError(""); return p.then(() => { setF(null); reload(); }).catch((e: Error) => setError(e.message)); };
  const put = (d: Deadline, p: object) => act(api(`/office/deadlines/${d.id}`, { method: "PUT", body: { area: d.area, name: d.name, who: d.who, due_day: d.due_day, due_after: d.due_after, is_active: d.is_active, ...p } }));
  const save = () => { const body = { area: f!.area, name: f!.name, who: f!.who, due_day: Number(f!.day), due_after: Number(f!.after), is_active: f!.active }; return act(f!.id ? api(`/office/deadlines/${f!.id}`, { method: "PUT", body }) : api("/office/deadlines", { method: "POST", body: { ...body, every_months: Number(f!.every) } })); };
  return (
    <Sheet open={open} wide title="Legal due dates" subtitle="Untick what your office does not need." onClose={onClose}>
      {error && <Message kind="error">{error}</Message>}
      {f ? (
        <>
          <div className="grid">
            <div className="field"><label htmlFor="l-area">Law</label><input id="l-area" list="l-areas" maxLength={40} value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /><datalist id="l-areas">{[...new Set(list.map((d) => d.area))].map((a) => <option key={a} value={a} />)}</datalist></div>
            <div className="field"><label htmlFor="l-name">Name</label><input id="l-name" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="l-who">For whom</label><input id="l-who" maxLength={200} value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} /></div>
            {!f.id && <div className="field"><label htmlFor="l-every">How often</label><select id="l-every" value={f.every} onChange={(e) => setF({ ...f, every: e.target.value })}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}{k === "12" ? " (April to March)" : ""}</option>)}</select></div>}
            <div className="field"><label htmlFor="l-day">Due on day</label><input id="l-day" type="number" min={1} max={31} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></div>
            <div className="field"><label htmlFor="l-after">Months after the period</label><input id="l-after" type="number" min={0} max={12} value={f.after} onChange={(e) => setF({ ...f, after: e.target.value })} /></div>
          </div>
          <p className="hint">A yearly date for April to March on 31 July is day 31, four months after. {f.id ? "This changes all later dates. For one extension, use Move the date instead." : ""}</p>
          <div className="row"><button type="button" className="primary" disabled={!f.name.trim() || !f.day} onClick={save}>Save</button><button type="button" onClick={() => setF(null)}>Back</button></div>
        </>
      ) : (
        <>
          <ul className="list">{list.map((d) => (
            <li key={d.id}><label className="check"><input type="checkbox" checked={d.is_active} aria-label={`Show ${d.name}`} onChange={(e) => put(d, { is_active: e.target.checked })} /></label>
              <div className="grow"><div className="title">{d.name} <span className="muted small">{d.area}</span></div><div className="meta">{EVERY[d.every_months]}, on day {d.due_day} {after(d.due_after)}{d.who && `. ${d.who}`}{d.clients > 0 && `. ${d.clients} ${d.clients === 1 ? "client" : "clients"}`}</div></div>
              <button type="button" className="link" onClick={() => setF({ id: d.id, area: d.area, name: d.name, who: d.who ?? "", every: String(d.every_months), day: String(d.due_day), after: String(d.due_after), active: d.is_active })}>Edit</button></li>
          ))}</ul>
          <div className="row" style={{ marginTop: "0.8rem" }}><button type="button" onClick={() => setF(empty)}><Icon name="plus" />Add a date</button><button type="button" onClick={() => act(api("/office/deadlines/checked", { method: "POST", body: {} }))}>I compared these with the portals today</button></div>
          <p className="hint">Last compared on {formatDate(list.map((d) => d.checked_on).sort()[0] ?? todayISO())}.</p>
        </>
      )}
    </Sheet>
  );
}
