import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, downloadFile, qs } from "../api";
import Message from "../components/Message";
import { Avatar, More } from "../components/Rows";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { formatDate, todayISO } from "../money";
import { useKept } from "../trail";
import { MonthPicker, monthLabel } from "./payrollParts";

type Mark = "P" | "A" | "H" | "L";
const WORD: Record<Mark, string> = { P: "Present", A: "Absent", H: "Half", L: "Leave" };
const LONG: Record<Mark, string> = { P: "present", A: "absent", H: "half day", L: "on leave" };
const TONE: Record<Mark, string> = { P: "tone-ok", A: "tone-danger", H: "tone-warn", L: "tone-info" };
const MARKS = Object.keys(WORD) as Mark[];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
interface Person { id: number; name: string; from: string; to: string; marks: Record<string, Mark>; by_self: string[]; week_off: string[]; counts: Record<Mark, number> & { off: number; unmarked: number } }
interface Month { last: string; locked: boolean; label: string; holidays: { day: string; name: string }[]; employees: Person[] }
interface Rules { week_off: number[]; self_on: boolean; desk_on: boolean; holidays: { day: string; name: string }[] }
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const firstName = (n: string) => n.split(" ")[0];
const plain = (n: number) => (n % 1 ? n.toFixed(1) : String(n));

/** One calendar for the whole office. It names only who was not simply present; a day is pressed to mark it at the side. */
export default function Attendance({ month, setMonth, say, fail }: { month: string; setMonth: (m: string) => void; say: (m: string) => void; fail: (m: string) => void }) {
  const today = todayISO();
  const [who, setWho] = useKept("who", "all");
  const [day, setDay] = useState(month === today.slice(0, 7) ? today : `${month}-01`);
  const [rules, setRules] = useState(false);
  const [several, setSeveral] = useState(false);
  const { data, error, reload } = useLoad(() => api<Month>(`/payroll/attendance${qs({ month })}`), month);
  const [local, setLocal] = useState<Record<string, Mark | null>>({}); // shown at once, before the server answers
  useEffect(() => setLocal({}), [data]);
  const goMonth = (m: string) => { setMonth(m); setDay(m === today.slice(0, 7) ? today : `${m}-01`); };
  const at = (e: Person, d: string) => (`${e.id}|${d}` in local ? local[`${e.id}|${d}`] : (e.marks[d] ?? null));
  async function mark(e: Person, d: string, status: Mark | null) {
    setLocal((l) => ({ ...l, [`${e.id}|${d}`]: status }));
    try { await api("/payroll/attendance", { method: "PUT", body: { employee_id: e.id, day: d, status } }); reload(); } catch (x) { fail((x as Error).message); reload(); }
  }
  const fill = (from: string, to: string) => api<{ marked: number }>("/payroll/attendance/fill", { method: "POST", body: { from, to } })
    .then((r) => { say(r.marked ? `${r.marked} ${r.marked === 1 ? "mark" : "marks"} added.` : "Nothing was left to mark."); reload(); }).catch((e: Error) => fail(e.message));
  if (error) return <Message kind="error">{error}</Message>;
  if (!data) return <p className="muted">Loading…</p>;

  const people = data.employees;
  const chosen = people.find((e) => String(e.id) === who);
  const shown = chosen ? [chosen] : people;
  const holiday = (d: string) => data.holidays.find((h) => h.day === d)?.name;
  const employed = (e: Person, d: string) => d >= e.from && d <= e.to;
  const off = (e: Person, d: string) => !!holiday(d) || e.week_off.includes(d);
  const days = Array.from({ length: Number(data.last.slice(8)) }, (_x, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const before = (weekday(days[0]) + 6) % 7; // the week starts on Monday
  const here = people.filter((e) => employed(e, day));
  const toMark = here.filter((e) => at(e, day) === null && !off(e, day));
  const upTo = month === today.slice(0, 7) ? today : data.last;
  const open = month <= today.slice(0, 7) && !data.locked && people.some((e) => days.some((d) => d <= upTo && employed(e, d) && !off(e, d) && at(e, d) === null));

  const words = (d: string): { text: string; cls: string }[] => {
    const h = holiday(d);
    const list: { text: string; cls: string }[] = h ? [{ text: h, cls: "tone-neutral" }] : [];
    let left = 0;
    for (const e of shown.filter((x) => employed(x, d))) {
      const m = at(e, d), n = chosen ? "" : `${firstName(e.name)} `;
      if (m === "P") { if (chosen) list.push({ text: "Present", cls: TONE.P }); } else if (m) list.push({ text: `${n}${{ A: "absent", H: "half", L: "leave" }[m]}`, cls: TONE[m] });
      else if (e.week_off.includes(d)) list.push({ text: `${n}off`, cls: "tone-neutral" });
      else if (!h && d <= today) left++;
    }
    if (left) list.push({ text: chosen ? "To mark" : `${left} to mark`, cls: "tone-warn" });
    return list.map((x) => ({ ...x, text: x.text.charAt(0).toUpperCase() + x.text.slice(1) }));
  };
  return (
    <>
      <div className="cols">
        <section className="card">
          <div className="row between"><div className="row"><MonthPicker month={month} setMonth={goMonth} />{data.locked && <span className="badge ok">Finalised</span>}</div>
            {people.length > 1 && (people.length <= 4 ? <Segmented label="Whose days" value={who} onChange={setWho} options={[{ value: "all", label: "Everyone" }, ...people.map((e) => ({ value: String(e.id), label: firstName(e.name) }))]} /> : <select aria-label="Whose days" style={{ width: "auto" }} value={who} onChange={(e) => setWho(e.target.value)}><option value="all">Everyone</option>{people.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>)}
          </div>
          <div className="cal-wd" aria-hidden="true">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d}>{d}</span>)}</div>
          <div className="cal">
            {Array.from({ length: before }, (_x, i) => <span key={i} />)}
            {days.map((d) => { const w = words(d); return <button type="button" key={d} className={`${d === today ? "today" : ""}${holiday(d) ? " closed" : ""}`} aria-pressed={d === day} aria-label={`${formatDate(d)}${w.length ? `: ${w.map((x) => x.text).join(", ")}` : ""}`} onClick={() => setDay(d)}><span className="n">{Number(d.slice(8))}</span>{w.slice(0, 3).map((x, i) => <small key={i} className={x.cls}>{i === 2 && w.length > 3 ? `and ${w.length - 2} more` : x.text}</small>)}</button>; })}
          </div>
          {!people.length && <p className="muted" style={{ marginTop: 14 }}>No one was employed in {data.label}. Add employees under Employees.</p>}
        </section>
        <div className="side">
          <section className="card">
            <h2 style={{ marginBottom: 4 }}>{DAYS[weekday(day)]}, {formatDate(day).replace(/ \d{4}$/, "")}</h2>
            {holiday(day) && <p className="muted small">Holiday: {holiday(day)}</p>}
            {toMark.length > 1 && !data.locked && day <= today && <button type="button" className="primary" style={{ width: "100%", margin: "8px 0 4px" }} onClick={() => fill(day, day)}>{toMark.length === here.length ? "Everyone is present" : "The rest are present"}</button>}
            {here.map((e) => (
              <div className="person-day" key={e.id}>
                <div className="who"><Avatar name={e.name} small /><div><b>{e.name}</b><small>{[`${plain(e.counts.P + e.counts.H / 2)} present`, e.counts.A + e.counts.H / 2 > 0 && `${plain(e.counts.A + e.counts.H / 2)} absent`, e.counts.L > 0 && `${e.counts.L} leave`].filter(Boolean).join(", ")}{e.by_self.includes(day) && at(e, day) === "P" ? ". Marked by the person" : at(e, day) === null && off(e, day) ? ". Off on this day" : ""}</small></div></div>
                <Segmented label={`${e.name}, ${formatDate(day)}`} value={at(e, day)} disabled={data.locked} onChange={(m) => { if (m === "P" && day > today) fail("A day that has not come yet can't be marked as present."); else void mark(e, day, at(e, day) === m ? null : m); }} options={MARKS.map((m) => ({ value: m, label: WORD[m] }))} />
              </div>
            ))}
            {!here.length && <p className="muted">No one was employed on this day.</p>}
            {here.length > 0 && !data.locked && <p className="muted tiny" style={{ margin: "10px 0 0" }}>Press the same word again to remove a mark.</p>}
          </section>
          <More items={[
            !data.locked && { icon: "cal", text: "Mark several days", onClick: () => setSeveral(true) },
            open && { icon: "tick", text: "Mark the rest of the month present", onClick: () => { if (window.confirm(`Mark everyone present on the working days up to ${formatDate(upTo)} that have no mark?\n\nMarks already made, weekly offs and holidays are not changed.`)) void fill(`${month}-01`, upTo); } },
            { icon: "home", text: "Holidays and the office's weekly off", onClick: () => setRules(true) },
            { icon: "screen", text: "Attendance by staff", to: "/office?tab=computers" },
            { icon: "save", text: "Register in Excel", onClick: () => void downloadFile(`/payroll/attendance.xlsx?month=${month}`, `Attendance ${monthLabel(month)}.xlsx`).catch((e: Error) => fail(e.message)) },
          ]} />
        </div>
      </div>
      <p className="section-foot">A day without a mark is never taken as an absence. Each person&apos;s own weekly off is set under Employees. Finalising a month locks its attendance.</p>
      <SeveralSheet open={several} people={people} start={day} onClose={() => setSeveral(false)} onDone={(m) => { setSeveral(false); say(m); reload(); }} />
      <RulesSheet open={rules} onClose={() => { setRules(false); reload(); }} />
    </>
  );
}

/** A leave of several days by its first and last day, for one person or more. */
function SeveralSheet({ open, people, start, onClose, onDone }: { open: boolean; people: Person[]; start: string; onClose: () => void; onDone: (m: string) => void }) {
  const [ids, setIds] = useState<number[]>([]);
  const [f, setF] = useState<{ from: string; to: string; status: Mark | "none" }>({ from: "", to: "", status: "L" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setIds(people.length === 1 ? [people[0].id] : []); setF({ from: start, to: start, status: "L" }); setError(""); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ marked: number }>("/payroll/attendance/range", { method: "PUT", body: { employee_ids: ids, from: f.from, to: f.to, status: f.status === "none" ? null : f.status } });
      onDone(`${r.marked} ${r.marked === 1 ? "day" : "days"} ${f.status === "none" ? "cleared" : `marked ${LONG[f.status]}`}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Mark several days" subtitle="Weekly offs and holidays in between are left alone." onClose={onClose} onSubmit={save} busy={busy} submitDisabled={!ids.length || !f.from || !f.to || f.to < f.from}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><span className="label">Who?</span><div className="row">{people.map((e) => <label key={e.id} className="check"><input type="checkbox" checked={ids.includes(e.id)} onChange={(x) => setIds(x.target.checked ? [...ids, e.id] : ids.filter((i) => i !== e.id))} /> {e.name}</label>)}</div></div>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <div className="field"><label htmlFor="sv-from">First day</label><input id="sv-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} /></div>
        <div className="field"><label htmlFor="sv-to">Last day</label><input id="sv-to" type="date" min={f.from} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
      </div>
      <div className="field" style={{ marginTop: "1rem" }}><span className="label">Mark as</span><Segmented label="Mark as" value={f.status} onChange={(status) => setF({ ...f, status })} options={[{ value: "L", label: "Leave" }, { value: "A", label: "Absent" }, { value: "H", label: "Half" }, { value: "P", label: "Present" }, { value: "none", label: "No mark" }]} /></div>
    </Sheet>
  );
}

function RulesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [r, setR] = useState<Rules | null>(null);
  const [h, setH] = useState({ day: "", name: "" });
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setError(""); api<Rules>("/payroll/attendance/rules").then(setR).catch((e: Error) => setError(e.message)); } }, [open]);
  const send = (path: string, method: string, body?: object) => { setError(""); return api<Rules>(path, { method, body }).then((x) => { setR(x); return x; }).catch((e: Error) => { setError(e.message); return null; }); };
  const rules = (week_off: number[]) => void send("/payroll/attendance/rules", "PUT", { week_off, self_on: r!.self_on, desk_on: r!.desk_on });
  return (
    <Sheet open={open} wide title="Holidays and weekly off" onClose={onClose}>
      {error && <Message kind="error">{error}</Message>}
      {r && (
        <>
          <h3>The office&apos;s weekly off</h3>
          <p className="muted small">For everyone who has no weekly off of their own. A change counts from today; the days before keep what they had.</p>
          <div className="checks">{DAYS.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={r.week_off.includes(i)} onChange={(e) => rules(e.target.checked ? [...r.week_off, i] : r.week_off.filter((x) => x !== i))} /> {d}</label>)}</div>
          <h3 style={{ marginTop: "1.4rem" }}>Holidays</h3>
          <div className="row">
            <input type="date" aria-label="Holiday date" style={{ width: "auto" }} value={h.day} onChange={(e) => setH({ ...h, day: e.target.value })} />
            <input aria-label="Name of the holiday" placeholder="Name, e.g. Uttarayan" style={{ maxWidth: "16rem" }} maxLength={80} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} />
            <button type="button" disabled={!h.day || !h.name.trim()} onClick={() => void send("/payroll/holidays", "POST", h).then((x) => x && setH({ day: "", name: "" }))}>Add</button>
          </div>
          <ul className="list" style={{ marginTop: "0.6rem" }}>{r.holidays.map((x) => <li key={x.day}><div className="grow">{x.name}<div className="meta">{DAYS[weekday(x.day)]}, {formatDate(x.day)}</div></div><button type="button" className="link danger" onClick={() => window.confirm(`Remove ${x.name}, ${formatDate(x.day)}?`) && void send(`/payroll/holidays/${x.day}`, "DELETE")}>Remove</button></li>)}{!r.holidays.length && <li className="muted">None yet.</li>}</ul>
          <p className="muted small" style={{ marginTop: "1rem" }}>PINs for the staff, and the computers they use, are under <Link to="/office?tab=computers">Office, Computers</Link>.</p>
        </>
      )}
    </Sheet>
  );
}
