import { useEffect, useState } from "react";
import { api, downloadFile, qs } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { formatDate, todayISO } from "../money";
import { DEVICE_KEY } from "./Attend";
import { MonthPicker, monthLabel } from "./payrollParts";

type Mark = "P" | "A" | "H" | "L";
const NEXT: Record<string, Mark | null> = { "": "P", P: "A", A: "H", H: "L", L: null };
const WORD: Record<Mark, string> = { P: "Present", A: "Absent", H: "Half day", L: "Paid leave" };
const MARKS = Object.keys(WORD) as Mark[];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
interface Person { id: number; name: string; from: string; to: string; marks: Record<string, Mark>; by_self: string[]; counts: Record<Mark, number> & { off: number; unmarked: number } }
interface Month { last: string; locked: boolean; label: string; week_off: number[]; holidays: { day: string; name: string }[]; employees: Person[] }
interface Rules { week_off: number[]; self_on: boolean; desk_on: boolean; holidays: { day: string; name: string }[]; devices: { id: number; name: string; created_at: string }[]; people: { id: number; name: string; has_pin: boolean }[]; key?: string }
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const shift = (d: string, by: number) => new Date(Date.parse(`${d}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** Attendance: one day at a time, or the whole month on a sheet. */
export default function Attendance({ month, setMonth, say, fail }: { month: string; setMonth: (m: string) => void; say: (m: string) => void; fail: (m: string) => void }) {
  const today = todayISO();
  const [view, setView] = useState<"day" | "month">("day");
  const [day, setDay] = useState(month === today.slice(0, 7) ? today : `${month}-01`);
  const [settings, setSettings] = useState(false);
  const { data, error, reload } = useLoad(() => api<Month>(`/payroll/attendance${qs({ month })}`), month);
  const [local, setLocal] = useState<Record<string, Mark | null>>({}); // shown at once, before the server answers
  useEffect(() => setLocal({}), [data]);
  const goDay = (d: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return; setDay(d); if (d.slice(0, 7) !== month) setMonth(d.slice(0, 7)); };
  const goMonth = (m: string) => { setMonth(m); setDay(m === today.slice(0, 7) ? today : `${m}-01`); };
  const at = (e: Person, d: string) => (`${e.id}|${d}` in local ? local[`${e.id}|${d}`] : (e.marks[d] ?? null));
  async function mark(e: Person, d: string, status: Mark | null) {
    setLocal((l) => ({ ...l, [`${e.id}|${d}`]: status }));
    try {
      await api("/payroll/attendance", { method: "PUT", body: { employee_id: e.id, day: d, status } });
      reload();
    } catch (x) { fail((x as Error).message); reload(); }
  }
  const fill = (from: string, to: string) => api<{ marked: number }>("/payroll/attendance/fill", { method: "POST", body: { from, to } })
    .then((r) => { say(r.marked ? `${r.marked} ${r.marked === 1 ? "mark" : "marks"} added.` : "Nothing was left to mark."); reload(); }).catch((e: Error) => fail(e.message));

  const holiday = (d: string) => data?.holidays.find((h) => h.day === d)?.name;
  const isOff = (d: string) => !!holiday(d) || !!data?.week_off.includes(weekday(d));
  const days = data ? Array.from({ length: Number(data.last.slice(8)) }, (_x, i) => `${month}-${String(i + 1).padStart(2, "0")}`) : [];
  const here = data?.employees.filter((e) => day >= e.from && day <= e.to) ?? [];
  const left = here.filter((e) => at(e, day) === null).length;
  const upTo = month === today.slice(0, 7) ? today : (data?.last ?? "");
  const count = (m: Mark) => here.filter((e) => at(e, day) === m).length;
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <div className="card flush">
        <div className="filters">
          <Segmented label="View" value={view} onChange={setView} options={[{ value: "day", label: "Day" }, { value: "month", label: "Month" }]} />
          {view === "day" ? (
            <div className="row">
              <button className="icon-only" aria-label="Previous day" onClick={() => goDay(shift(day, -1))}><Icon name="chevronLeft" /></button>
              <input type="date" aria-label="Day" value={day} style={{ width: "auto" }} onChange={(e) => goDay(e.target.value)} />
              <button className="icon-only" aria-label="Next day" onClick={() => goDay(shift(day, 1))}><Icon name="chevronRight" /></button>
              {day !== today && <button className="link" onClick={() => goDay(today)}>Today</button>}
            </div>
          ) : <MonthPicker month={month} setMonth={goMonth} />}
          {data?.locked && <span className="badge ok">Finalised</span>}
          <span className="spacer" />
          <button onClick={() => setSettings(true)}>Holidays and staff page</button>
          <button onClick={() => downloadFile(`/payroll/attendance.xlsx?month=${month}`, `Attendance ${monthLabel(month)}.xlsx`).catch((e: Error) => fail(e.message))}><Icon name="download" />Excel</button>
        </div>

        {data && view === "day" && (
          <>
            <div className="day-head">
              <div>
                <strong>{DAYS[weekday(day)]}, {formatDate(day)}</strong>
                {holiday(day) ? <span className="badge neutral">Holiday: {holiday(day)}</span> : isOff(day) && <span className="badge neutral">Weekly off</span>}
                <div className="muted small">{here.length ? [`${count("P")} present`, count("A") && `${count("A")} absent`, count("H") && `${count("H")} half day`, count("L") && `${count("L")} on leave`, left && `${left} not marked`].filter(Boolean).join(", ") : "No one is employed on this day."}</div>
              </div>
              {left > 0 && !data.locked && day <= today && <button className="primary" onClick={() => fill(day, day)}>{left === here.length ? "Everyone is present" : "The rest are present"}</button>}
            </div>
            <div className="table-wrap"><table><tbody>
              {here.map((e) => (
                <tr key={e.id}>
                  <td style={{ verticalAlign: "middle" }}><strong style={{ fontWeight: 600 }}>{e.name}</strong>{e.by_self.includes(day) && at(e, day) === "P" && <div className="muted tiny">Marked by the employee</div>}</td>
                  <td className="right">
                    <div className="day-marks" role="group" aria-label={`Attendance of ${e.name}`}>
                      {MARKS.map((m) => <button key={m} className={`day-mark ${m}`} aria-pressed={at(e, day) === m} disabled={data.locked || (m === "P" && day > today)} title={at(e, day) === m ? "Press again to remove the mark" : undefined} onClick={() => mark(e, day, at(e, day) === m ? null : m)}>{WORD[m]}</button>)}
                    </div>
                  </td>
                </tr>
              ))}
              {!here.length && <tr><td className="empty-cell">Add employees under Employees first.</td></tr>}
            </tbody></table></div>
          </>
        )}

        {data && view === "month" && (
          <>
            <div className="day-head">
              <span className="muted small"><b className="P">P</b> present, <b className="A">A</b> absent, <b className="H">H</b> half day, <b className="L">L</b> paid leave. The first columns are the totals; None is working days without a mark. Grey days are weekly offs and holidays.</span>
              {!data.locked && upTo && data.employees.some((e) => e.counts.unmarked > 0) && <button onClick={() => window.confirm(`Mark everyone present on the working days up to ${formatDate(upTo)} that have no mark?\n\nMarks already made are not changed.`) && fill(`${month}-01`, upTo)}>Mark the rest present</button>}
            </div>
            <div className="table-wrap"><table className="attendance">
              <thead><tr><th>Employee</th>{["P", "A", "H", "L"].map((m) => <th key={m} className={`sum ${m}`} title={WORD[m as Mark]}>{m}</th>)}<th className="sum" title="Working days without a mark">None</th>{days.map((d) => <th key={d} className={isOff(d) ? "off" : ""} title={holiday(d) ?? DAYS[weekday(d)]}>{Number(d.slice(8))}</th>)}</tr></thead>
              <tbody>
                {data.employees.map((e) => (
                  <tr key={e.id}>
                    <td>{e.name}</td>
                    {MARKS.map((m) => <td key={m} className="num-text sum">{days.filter((d) => at(e, d) === m).length || "–"}</td>)}
                    <td className="num-text sum" style={e.counts.unmarked ? { color: "var(--warn)" } : undefined}>{e.counts.unmarked || "–"}</td>
                    {days.map((d) => {
                      const m = at(e, d);
                      return (
                        <td key={d} className={isOff(d) ? "off" : ""}>
                          {d >= e.from && d <= e.to && <button className={`mark ${m ?? ""}`} disabled={data.locked} aria-label={`${e.name}, ${formatDate(d)}: ${m ? WORD[m] : "no mark"}`} title={m ? WORD[m] : holiday(d)} onClick={() => mark(e, d, NEXT[m ?? ""] === "P" && d > today ? "A" : NEXT[m ?? ""])}>{m ?? "·"}</button>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {!data.employees.length && <tr><td colSpan={37} className="empty-cell">No one was employed in {data.label}.</td></tr>}
              </tbody>
            </table></div>
          </>
        )}
      </div>
      <p className="section-foot" style={{ marginTop: 0 }}>A day without a mark is not taken as an absence. Attendance does not reduce the salary by itself; to cut it, use Edit under Salaries. Finalising a month locks its attendance.</p>
      <RulesSheet open={settings} onClose={() => { setSettings(false); reload(); }} />
    </>
  );
}

function RulesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [r, setR] = useState<Rules | null>(null);
  const [h, setH] = useState({ day: "", name: "" });
  const [pins, setPins] = useState<Record<number, string>>({});
  const [pc, setPc] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [approved, setApproved] = useState(false);
  useEffect(() => {
    if (!open) return;
    setError("");
    setNotice("");
    setPins({});
    setPc("");
    try { setApproved(!!localStorage.getItem(DEVICE_KEY)); } catch { setApproved(false); }
    api<Rules>("/payroll/attendance/rules").then(setR).catch((e: Error) => setError(e.message));
  }, [open]);
  const send = (path: string, method: string, body?: object, done = "") => { setError(""); setNotice(""); return api<Rules>(path, { method, body }).then((x) => { setR(x); setNotice(done); return x; }).catch((e: Error) => { setError(e.message); return null; }); };
  const rules = (p: Partial<Pick<Rules, "week_off" | "self_on" | "desk_on">>) => void send("/payroll/attendance/rules", "PUT", { week_off: r!.week_off, self_on: r!.self_on, desk_on: r!.desk_on, ...p });
  async function approve() {
    const x = await send("/payroll/attendance/devices", "POST", { name: pc });
    if (!x?.key) return;
    try { localStorage.setItem(DEVICE_KEY, x.key); setApproved(true); setPc(""); setNotice("This computer can now show the staff page."); } catch { setError("This browser does not allow saving, so the computer can't be approved. Try outside a private window."); }
  }
  return (
    <Sheet open={open} wide title="Holidays and staff page" onClose={onClose}>
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      {r && (
        <>
          <div className="section-label" style={{ paddingLeft: 0 }}>Weekly off</div>
          <div className="checks">{DAYS.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={r.week_off.includes(i)} onChange={(e) => rules({ week_off: e.target.checked ? [...r.week_off, i] : r.week_off.filter((x) => x !== i) })} /> {d}</label>)}</div>
          <div className="section-label" style={{ paddingLeft: 0, marginTop: "1.1rem" }}>Holidays</div>
          <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
            <input type="date" aria-label="Holiday date" style={{ width: "auto" }} value={h.day} onChange={(e) => setH({ ...h, day: e.target.value })} />
            <input aria-label="Name of the holiday" placeholder="Name, e.g. Uttarayan" style={{ maxWidth: "16rem" }} maxLength={80} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} />
            <button type="button" disabled={!h.day || !h.name.trim()} onClick={() => void send("/payroll/holidays", "POST", h).then((x) => x && setH({ day: "", name: "" }))}>Add</button>
          </div>
          <div className="doc-chips">{r.holidays.map((x) => <button type="button" key={x.day} className="doc-chip" title="Press to remove" onClick={() => window.confirm(`Remove ${x.name}, ${formatDate(x.day)}?`) && void send(`/payroll/holidays/${x.day}`, "DELETE")}>{formatDate(x.day)}, {x.name} ×</button>)}</div>

          <div className="section-label" style={{ paddingLeft: 0, marginTop: "1.1rem" }}>Staff mark themselves</div>
          <label className="check"><input type="checkbox" checked={r.self_on} onChange={(e) => rules({ self_on: e.target.checked })} /> Let staff mark themselves present with a PIN</label>
          <p className="hint">On a computer you approve, staff open the staff page, press their name and type their PIN. That is all they can do there: they have no login and see no salaries, clients or bills.</p>
          <label className="check"><input type="checkbox" checked={r.desk_on} onChange={(e) => rules({ desk_on: e.target.checked })} /> Let staff keep work up to date with the same PIN (staff desk)</label>
          <p className="hint">On an approved computer they see clients&apos; names, mobile numbers and work, and can update it under their own name. They see no fees, bills, PAN or salaries.</p>
          {(r.self_on || r.desk_on) && (
            <>
              <table>
                <thead><tr><th>Employee</th><th>PIN (4 to 6 digits)</th><th /></tr></thead>
                <tbody>{r.people.map((p) => (
                  <tr key={p.id}><td style={{ verticalAlign: "middle" }}>{p.name}{!p.has_pin && <div className="tiny" style={{ color: "var(--warn)" }}>No PIN yet</div>}</td>
                    <td><input aria-label={`New PIN for ${p.name}`} type="password" autoComplete="new-password" inputMode="numeric" maxLength={6} style={{ maxWidth: "8rem" }} placeholder={p.has_pin ? "Set" : ""} value={pins[p.id] ?? ""} onChange={(e) => setPins({ ...pins, [p.id]: e.target.value.replace(/\D/g, "") })} /></td>
                    <td className="right"><button type="button" disabled={(pins[p.id] ?? "").length < 4} onClick={() => void send(`/payroll/attendance/pin/${p.id}`, "PUT", { pin: pins[p.id] }, `PIN saved for ${p.name}. Tell it only to them.`).then((x) => x && setPins({ ...pins, [p.id]: "" }))}>{p.has_pin ? "Change" : "Save"}</button></td></tr>
                ))}</tbody>
              </table>
              <div className="small muted" style={{ margin: "0.9rem 0 0.3rem" }}>Approved computers</div>
              {r.devices.map((d) => <div key={d.id} className="row between" style={{ marginBottom: "0.3rem" }}><span>{d.name}</span><button type="button" className="link danger" onClick={() => window.confirm(`Stop using ${d.name} for attendance?`) && void send(`/payroll/attendance/devices/${d.id}`, "DELETE")}>Remove</button></div>)}
              <div className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}>
                <input aria-label="Name of this computer" placeholder="Name this computer, e.g. Reception" style={{ maxWidth: "16rem" }} maxLength={80} value={pc} onChange={(e) => setPc(e.target.value)} />
                <button type="button" disabled={!pc.trim()} onClick={approve}>Approve this computer</button>
                {approved && r.self_on && <a href="/attend" target="_blank" rel="noreferrer">Open the attendance page</a>}
                {approved && r.desk_on && <a href="/desk" target="_blank" rel="noreferrer">Open the staff desk</a>}
              </div>
              <p className="hint">To use another computer, log in there once, approve it here, and log out again. Save <b>{location.origin}{r.desk_on ? "/desk" : "/attend"}</b> as its bookmark.</p>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
