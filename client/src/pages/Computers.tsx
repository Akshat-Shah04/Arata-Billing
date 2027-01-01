import { useState } from "react";
import { api, setDevice } from "../api";
import { useAuth } from "../auth";
import Message from "../components/Message";
import { useLoad } from "../hooks";

interface Waiting { id: number; name: string; code: string; asked_at: string }
interface Computer { id: number; name: string; may_bill: boolean; created_at: string; seen_at: string | null; this_one: boolean }
interface List { by_name: string; by_number: string[]; waiting: Waiting[]; items: Computer[]; desk_on: boolean }
interface Staff { week_off: number[]; self_on: boolean; desk_on: boolean; people: { id: number; name: string; has_pin: boolean }[]; key?: string }
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });

/** Which computers of the office are connected, what each may open, and the PINs with which staff use them. */
export default function Computers() {
  const { app } = useAuth();
  const list = useLoad(() => api<List>("/office/computers"), "computers", true);
  const staff = useLoad(() => (app.payroll ? api<Staff>("/payroll/attendance/rules") : Promise.resolve(null)), "staff-access");
  const [pins, setPins] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const act = async <T,>(path: string, method: string, body: object | undefined, done: string): Promise<T | null> => {
    setError(""); setNotice("");
    try { const r = await api<T>(path, { method, body }); setNotice(done); list.reload(); staff.reload(); return r; } catch (e) { setError((e as Error).message); return null; }
  };
  const c = list.data;
  const s = staff.data;
  const billing = (name: string) => window.confirm(`Allow billing on ${name}?\n\nBills, fees, PAN and salaries can then be opened there with your password. Do this only for a computer that staff do not use.`);
  const allow = (w: Waiting, b: boolean) => (!b || billing(w.name)) && void act(`/office/computers/waiting/${w.id}/allow`, "POST", { billing: b }, b ? `${w.name} now opens billing, after you log in there.` : `${w.name} now opens the staff desk.`);
  const change = (x: Computer, b: boolean) => (!b || billing(x.name)) && void act(`/office/computers/${x.id}`, "PUT", { name: x.name, billing: b }, b ? `${x.name} now opens billing, after you log in there.` : `${x.name} now opens only the staff desk.`);
  const remove = (x: Computer) => window.confirm(`Remove ${x.name}?\n\nIt opens nothing from now on, until you allow it again.`) && void act(`/office/computers/${x.id}`, "DELETE", undefined, `${x.name} is removed.`);
  const rules = (p: Partial<Pick<Staff, "self_on" | "desk_on">>) => void act("/payroll/attendance/rules", "PUT", { week_off: s!.week_off, self_on: s!.self_on, desk_on: s!.desk_on, ...p }, "Saved.");
  /** The computer the administrator is sitting at, for the staff desk as well. */
  async function here() {
    const name = app.place === "main" && app.single_admin ? "Main computer" : window.prompt("Name of this computer, e.g. Reception")?.trim();
    if (!name) return;
    const r = await act<Staff>("/payroll/attendance/devices", "POST", { name }, "The staff desk can be opened on this computer.");
    if (r?.key && !setDevice(r.key)) setError("This browser does not keep anything, so the staff desk can't be used in it. Try outside a private window.");
  }
  if (list.error) return <Message kind="error">{list.error}</Message>;
  if (!c) return <p className="muted">Loading…</p>;
  const mine = c.items.some((x) => x.this_one);
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      {c.waiting.length > 0 && (
        <section className="card waiting-card"><h2>Waiting to be allowed</h2>
          <p className="muted small">Allow a computer only if the same code is on its screen.</p>
          <ul className="list computers">{c.waiting.map((w) => (
            <li key={w.id}><span className="connect-code small">{w.code}</span><div className="grow"><div className="title">{w.name}</div><div className="meta">Asked {when(w.asked_at)}</div></div>
              <span className="row" style={{ gap: "0.5rem", flexWrap: "wrap" }}><button className="primary" onClick={() => allow(w, false)}>Staff desk only</button><button onClick={() => allow(w, true)}>Billing too</button><button className="link danger" onClick={() => void act(`/office/computers/waiting/${w.id}`, "DELETE", undefined, `${w.name} is refused.`)}>Refuse</button></span></li>
          ))}</ul>
        </section>
      )}
      <section className="card"><h2>Connected computers</h2>
        <ul className="list computers">
          {app.single_admin && <li><div className="grow"><div className="title">Main computer{app.place === "main" && " (this one)"}</div><div className="meta">The software runs here. Keep it switched on while others work.</div></div><span className="badge info">Everything</span></li>}
          {c.items.map((x) => (
            <li key={x.id}><div className="grow"><div className="title">{x.name}{x.this_one && " (this one)"}</div><div className="meta">{x.seen_at ? `Last used ${when(x.seen_at)}` : "Not used yet"}</div></div>
              <span className={`badge ${x.may_bill ? "warn" : "neutral"}`}>{x.may_bill ? "Billing too" : "Staff desk only"}</span>
              {app.single_admin && !(x.this_one && app.place === "main") && <button className="link" onClick={() => change(x, !x.may_bill)}>{x.may_bill ? "Staff desk only" : "Allow billing"}</button>}
              <button className="link danger" onClick={() => remove(x)}>Remove</button></li>
          ))}
        </ul>
        {app.payroll && !mine && app.place === "main" && <button style={{ marginTop: "0.7rem" }} onClick={() => void here()}>Use the staff desk on this computer as well</button>}
      </section>
      <section className="card"><h2>Connect another computer</h2>
        {app.single_admin ? (
          <ol className="connect-steps">
            <li>On that computer, open the browser and type <strong className="path">{c.by_name}</strong></li>
            <li>Type a name for it, such as Reception, and press <strong>Ask to connect</strong>.</li>
            <li>It appears on this page with a code. Press <strong>Staff desk only</strong>.</li>
          </ol>
        ) : <p>On that computer, open <strong className="path">{c.by_name}/desk</strong> after logging in there once and pressing the button above.</p>}
        {c.by_number.length > 0 && <p className="muted small">If the name does not open, use {c.by_number.map((n, i) => <span key={n}>{i > 0 && " or "}<span className="path">{n}</span></span>)}. Both computers have to be on the same office network.</p>}
      </section>
      {s && (
        <section className="card"><h2>What staff can do</h2>
          <label className="check"><input type="checkbox" checked={s.desk_on} onChange={(e) => rules({ desk_on: e.target.checked })} /> Staff desk: staff press their name and keep work up to date</label>
          <p className="hint">They see clients&apos; names, mobile numbers and work. They see no fees, bills, PAN or salaries.</p>
          <label className="check"><input type="checkbox" checked={s.self_on} onChange={(e) => rules({ self_on: e.target.checked })} /> Attendance: staff mark themselves present, with a PIN</label>
          {(s.self_on || s.desk_on) && (
            <table style={{ marginTop: "0.8rem" }}>
              <thead><tr><th>Employee</th><th>PIN, 4 to 6 digits (optional)</th><th /></tr></thead>
              <tbody>{s.people.map((p) => (
                <tr key={p.id}><td style={{ verticalAlign: "middle" }}>{p.name}{!p.has_pin && <div className="tiny muted">{s.self_on ? "Needs a PIN for attendance" : "Opens by pressing the name"}</div>}</td>
                  <td><input aria-label={`New PIN for ${p.name}`} type="password" autoComplete="new-password" inputMode="numeric" maxLength={6} style={{ maxWidth: "8rem" }} placeholder={p.has_pin ? "Set" : ""} value={pins[p.id] ?? ""} onChange={(e) => setPins({ ...pins, [p.id]: e.target.value.replace(/\D/g, "") })} /></td>
                  <td className="right"><button disabled={(pins[p.id] ?? "").length < 4} onClick={() => void act(`/payroll/attendance/pin/${p.id}`, "PUT", { pin: pins[p.id] }, `PIN saved for ${p.name}. Tell it only to them.`).then((x) => x && setPins({ ...pins, [p.id]: "" }))}>{p.has_pin ? "Change" : "Save"}</button></td></tr>
              ))}{!s.people.length && <tr><td colSpan={3} className="empty-cell">No employees yet. Add them under Payroll.</td></tr>}</tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
