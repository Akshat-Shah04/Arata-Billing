import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth";
import BrandMark from "../components/BrandMark";
import Message from "../components/Message";
import { formatDate } from "../money";

/** The key of this computer, kept in its browser once the administrator has approved it. */
export const DEVICE_KEY = "billing_attendance_device";
interface Person { id: number; name: string; has_pin: boolean; marked: boolean }

async function call<T>(body?: object): Promise<T> {
  let key = "";
  try { key = localStorage.getItem(DEVICE_KEY) ?? ""; } catch { /* treated as not approved */ }
  const res = await fetch("/api/attend", { method: body ? "POST" : "GET", headers: { "X-Device": key, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? "The software could not be reached. Try again.");
  return data as T;
}

/** The staff page: press your name, type your PIN, and you are marked present for today. No login, and nothing else to see. */
export default function Attend() {
  const { app } = useAuth();
  const [list, setList] = useState<{ today: string; desk: boolean; people: Person[] } | null>(null);
  const [who, setWho] = useState<Person | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { call<{ today: string; desk: boolean; people: Person[] }>().then((r) => { setList(r); setError(""); }).catch((e: Error) => { setList(null); setError(e.message); }); }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60_000); // a page left open overnight moves on to the new day
    return () => clearInterval(t);
  }, [load]);
  // The next person must not find someone else's name open.
  useEffect(() => {
    if (!who && !done) return;
    const t = setTimeout(() => { setWho(null); setPin(""); setDone(""); setError(""); }, done ? 4000 : 30_000);
    return () => clearTimeout(t);
  }, [who, done, pin]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await call<{ name: string; already: boolean }>({ employee_id: who!.id, pin });
      setDone(r.already ? `${r.name}, you were already marked present today.` : `${r.name}, you are marked present.`);
      setWho(null);
      load();
    } catch (x) { setError((x as Error).message); } finally { setPin(""); setBusy(false); }
  }
  return (
    <div className="login-wrap">
      <div className="card attend-card">
        <BrandMark size={56} />
        <h1>Attendance</h1>
        <p className="lede">{app.name}{list && <><br />{new Date(`${list.today}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" })}, {formatDate(list.today)}</>}</p>
        {error && <Message kind="error">{error}</Message>}
        {done && <Message kind="notice"><strong>{done}</strong></Message>}
        {who ? (
          <form onSubmit={submit}>
            <div className="field"><label htmlFor="at-pin">{who.name}, type your PIN</label><input id="at-pin" className="pin" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></div>
            <div className="row" style={{ marginTop: "1rem", gap: "0.6rem" }}>
              <button type="button" onClick={() => { setWho(null); setPin(""); setError(""); }}>Back</button>
              <button className="primary" style={{ flex: 1 }} disabled={busy || pin.length < 4}>I am present</button>
            </div>
          </form>
        ) : list && !done && (
          <div className="attend-names">
            {list.people.map((p) => <button key={p.id} disabled={p.marked} onClick={() => { setError(""); setWho(p); }}>{p.name}{p.marked && <span className="badge ok">Done</span>}</button>)}
            {!list.people.length && <p className="muted">No employees yet.</p>}
          </div>
        )}
        {list?.desk && !who && <p style={{ margin: "1rem auto 0" }}><a href="/desk">Open the staff desk</a></p>}
      </div>
    </div>
  );
}
