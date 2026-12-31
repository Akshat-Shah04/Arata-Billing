import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../auth";
import BrandMark from "../components/BrandMark";
import Icon from "../components/Icon";
import Message from "../components/Message";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { NoteList, NoteSheet, ProgressSheet, WorkBadges } from "../components/WorkParts";
import { useDebounced } from "../hooks";
import { formatDate } from "../money";
import { workName, type DeskTask, type Note } from "../work";
import { DEVICE_KEY } from "./Attend";

interface Who { id: number; name: string; has_pin: boolean }
interface Lists { people: { id: number; name: string }[]; docs: { id: number; name: string; shared: boolean }[]; clients: { id: number; name: string; group_name: string | null }[] }
interface Board { today: string; items: DeskTask[]; notes: Note[] }
class DeskError extends Error { constructor(public status: number, message: string) { super(message); } }
/** Closed after ten quiet minutes, so the next person never works under someone else's name. */
const QUIET_MS = 10 * 60_000;

/** The staff desk: choose your name, type your PIN, and keep your work up to date. No fees, no bills, no login. */
export default function Desk() {
  const { app } = useAuth();
  // Kept in memory only: closing or reloading the page ends it.
  const pass = useRef("");
  const [me, setMe] = useState("");
  const [list, setList] = useState<Who[] | null>(null);
  const [who, setWho] = useState<Who | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = useCallback((why = "") => { pass.current = ""; setMe(""); setWho(null); setPin(""); setError(why); }, []);
  const call = useCallback(async <T,>(path: string, method = "GET", body?: unknown): Promise<T> => {
    let key = "";
    try { key = localStorage.getItem(DEVICE_KEY) ?? ""; } catch { /* treated as not approved */ }
    const res = await fetch(`/api/desk${path}`, { method, headers: { "X-Device": key, ...(pass.current ? { "X-Desk": pass.current } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok) { const e = new DeskError(res.status, data?.error ?? "The software could not be reached. Try again."); if (res.status === 401 && pass.current) close(e.message); throw e; }
    return data as T;
  }, [close]);
  useEffect(() => { if (!me) call<{ people: Who[] }>("").then((r) => setList(r.people)).catch((e: Error) => { setList(null); setError(e.message); }); }, [me, call]);
  useEffect(() => {
    if (!me) return;
    let t = setTimeout(() => close("Closed after 10 quiet minutes."), QUIET_MS);
    const again = () => { clearTimeout(t); t = setTimeout(() => close("Closed after 10 quiet minutes."), QUIET_MS); };
    for (const e of ["keydown", "pointerdown"]) window.addEventListener(e, again);
    return () => { clearTimeout(t); for (const e of ["keydown", "pointerdown"]) window.removeEventListener(e, again); };
  }, [me, close]);
  async function open(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try { const r = await call<{ pass: string; name: string }>("/open", "POST", { employee_id: who!.id, pin }); pass.current = r.pass; setMe(r.name); setWho(null); } catch (x) { setError((x as Error).message); } finally { setPin(""); setBusy(false); }
  }
  if (me) return <Board me={me} call={call} onClose={() => close()} />;
  return (
    <div className="login-wrap">
      <div className="card attend-card">
        <BrandMark size={56} /><h1>Staff desk</h1><p className="lede">{app.name}</p>
        {error && <Message kind="error">{error}</Message>}
        {who ? (
          <form onSubmit={open}>
            <div className="field"><label htmlFor="d-pin">{who.name}, type your PIN</label><input id="d-pin" className="pin" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></div>
            <div className="row" style={{ marginTop: "1rem", gap: "0.6rem" }}><button type="button" onClick={() => { setWho(null); setPin(""); setError(""); }}>Back</button><button className="primary" style={{ flex: 1 }} disabled={busy || pin.length < 4}>Open my work</button></div>
          </form>
        ) : list && <div className="attend-names">{list.map((p) => <button key={p.id} disabled={!p.has_pin} onClick={() => { setError(""); setWho(p); }}>{p.name}{!p.has_pin && <span className="badge neutral">No PIN</span>}</button>)}{!list.length && <p className="muted">No employees yet.</p>}</div>}
      </div>
    </div>
  );
}

function Board({ me, call, onClose }: { me: string; call: <T>(path: string, method?: string, body?: unknown) => Promise<T>; onClose: () => void }) {
  const [show, setShow] = useState<"mine" | "all" | "notes">("mine");
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [data, setData] = useState<Board | null>(null);
  const [lists, setLists] = useState<Lists>({ people: [], docs: [], clients: [] });
  const [work, setWork] = useState<DeskTask | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<{ id: number; name: string } | "any" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(() => call<Board>(`/work?mine=${show === "mine"}&q=${encodeURIComponent(q)}`).then((d) => { setData(d); setError(""); }).catch((e: Error) => setError(e.message)), [call, show, q]);
  useEffect(() => { void load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  useEffect(() => { call<Lists>("/lists").then(setLists).catch(() => {}); }, [call]);
  const saved = (m: string) => { setNotice(m); setWork(null); setAdding(false); setNote(null); void load(); };
  const act = (p: Promise<unknown>, m: string) => p.then(() => saved(m)).catch((e: Error) => setError(e.message));
  const mine = data?.notes.filter((n) => n.person_name === me || n.person_id === null) ?? [];
  return (
    <main className="desk">
      <PageHead me={me} onAdd={() => setAdding(true)} onNote={() => setNote("any")} onClose={onClose} />
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="row" style={{ marginBottom: "0.8rem" }}>
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: "mine", label: "My work" }, { value: "all", label: "Everyone's" }, { value: "notes", label: `Notes${mine.length ? ` (${mine.length})` : ""}` }]} />
        {show !== "notes" && <div className="search" style={{ flex: "1 1 220px" }}><Icon name="search" /><input type="search" aria-label="Search" placeholder="Client, family, mobile or work" value={text} onChange={(e) => setText(e.target.value)} /></div>}
      </div>
      {show === "notes" ? (
        <div className="card">{data && <NoteList notes={[...mine, ...data.notes.filter((n) => !mine.includes(n))]} showClient onDone={(n) => void act(call(`/notes/${n.id}/done`, "POST", {}), "Note done.")} />}{data && !data.notes.length && <p className="muted" style={{ margin: 0 }}>No open notes.</p>}</div>
      ) : (
        <>
          {data?.items.map((t) => (
            <section key={t.id} className="card desk-card">
              <div className="row between"><div><strong>{t.client_name}</strong>{t.client_phone && <a className="small" href={`tel:+91${t.client_phone}`}> {t.client_phone}</a>}<div>{workName(t)}</div></div><div className="row"><button className="link" onClick={() => setNote({ id: t.client_id, name: t.client_name })}>Note</button><button className="primary" onClick={() => { setNotice(""); setWork(t); }}>Update</button></div></div>
              <p style={{ margin: "0.4rem 0" }}>{t.line}</p>
              {t.docs.length > 0 && t.status !== "done" && <div className="doc-chips">{t.docs.map((d) => <button key={d.id} className={`doc-chip${d.received_on ? " got" : ""}`} title={d.received_on ? `Received ${formatDate(d.received_on)}. Press to undo` : "Press when it is received"} onClick={() => void act(call(`/work/${t.id}/docs/${d.id}`, "PUT", { received: !d.received_on }), `${d.name}: ${d.received_on ? "not received" : "received"}.`)}>{d.name}</button>)}</div>}
              <div style={{ marginTop: "0.5rem" }}><WorkBadges t={t} />{show === "all" || q ? <span className="muted small"> {t.doer_name ?? "Nobody does this yet"}</span> : null}</div>
            </section>
          ))}
          {data && !data.items.length && <div className="card empty"><strong>{q ? "Nothing found" : "Nothing open"}</strong>{show === "mine" && !q ? "Look under Everyone's, or add work." : ""}</div>}
        </>
      )}
      <ProgressSheet task={work} people={lists.people} save={(id, body) => call(`/work/${id}/progress`, "PUT", body)} onClose={() => setWork(null)} onDone={saved} />
      <NoteSheet open={note !== null} client={note === "any" ? null : note} people={lists.people} save={(body) => call("/notes", "POST", body)} onClose={() => setNote(null)} onDone={saved} />
      <AddSheet open={adding} lists={lists} save={(body) => call("/work", "POST", body)} onClose={() => setAdding(false)} onDone={saved} />
    </main>
  );
}
function PageHead({ me, onAdd, onNote, onClose }: { me: string; onAdd: () => void; onNote: () => void; onClose: () => void }) {
  return <div className="page-head"><h1>{me}</h1><div className="toolbar"><button onClick={onNote}><Icon name="message" />Note</button><button onClick={onAdd}><Icon name="plus" />Add work</button><button onClick={onClose}><Icon name="logout" />Close</button></div></div>;
}
function AddSheet({ open, lists, save, onClose, onDone }: { open: boolean; lists: Lists; save: (body: object) => Promise<unknown>; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState({ client: "", title: "", due: "" });
  const [need, setNeed] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ client: "", title: "", due: "" }); setNeed([]); setError(""); } }, [open]);
  const label = (c: Lists["clients"][number]) => (lists.clients.filter((x) => x.name === c.name).length > 1 ? `${c.name} (${c.group_name ?? `no. ${c.id}`})` : c.name);
  const client = lists.clients.find((c) => label(c).toLowerCase() === f.client.trim().toLowerCase());
  async function submit() {
    if (!client) return setError("Choose the client from the list. A new client is added by the administrator.");
    setBusy(true); setError("");
    try { await save({ client_ids: [client.id], title: f.title, due_on: f.due || null, docs: need }); onDone(`${f.title.trim()} added for ${client.name}.`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Add work" onClose={onClose} onSubmit={submit} busy={busy} submitDisabled={!f.client.trim() || !f.title.trim()}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="a-client">Client</label><input id="a-client" list="a-clients" autoFocus autoComplete="off" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} /><datalist id="a-clients">{lists.clients.map((c) => <option key={c.id} value={label(c)} />)}</datalist></div>
      <div className="grid" style={{ marginTop: "0.85rem" }}><div className="field"><label htmlFor="a-title">Work</label><input id="a-title" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div><div className="field"><label htmlFor="a-due">Due date</label><input id="a-due" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></div></div>
      <div className="section-label" style={{ paddingLeft: 0, marginTop: "1rem" }}>Documents needed</div>
      <div className="checks">{lists.docs.map((d) => <label key={d.id} className="check"><input type="checkbox" checked={need.includes(d.id)} onChange={(e) => setNeed(e.target.checked ? [...need, d.id] : need.filter((x) => x !== d.id))} /> {d.name}</label>)}</div>
    </Sheet>
  );
}
