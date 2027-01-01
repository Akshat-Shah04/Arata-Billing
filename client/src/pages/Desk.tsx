import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ask } from "../api";
import { useAuth } from "../auth";
import BrandMark from "../components/BrandMark";
import Icon from "../components/Icon";
import Message from "../components/Message";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { NoteList, NoteSheet, ProgressSheet, WorkBadges } from "../components/WorkParts";
import { useDebounced, useLive } from "../hooks";
import { formatDate } from "../money";
import { useList } from "../components/Pager";
import { named, phoneText } from "../people";
import { workName, type DeskTask, type Note } from "../work";

interface Who { id: number; name: string; has_pin: boolean }
interface Lists { docs: { id: number; name: string; shared: boolean }[]; clients: { id: number; name: string; group_name: string | null }[] }
interface Board { today: string; items: DeskTask[]; notes: Note[] }
class DeskError extends Error { constructor(public status: number, message: string) { super(message); } }
/** Whose desk this is, kept until the browser is closed, so that reloading the page does not ask again. */
const KEPT = "billing_desk";
const kept = (): { pass: string; name: string } | null => { try { return JSON.parse(sessionStorage.getItem(KEPT) ?? "null"); } catch { return null; } };
const keep = (v: { pass: string; name: string } | null) => { try { if (v) sessionStorage.setItem(KEPT, JSON.stringify(v)); else sessionStorage.removeItem(KEPT); } catch { /* asked again after a reload */ } };

/** The staff desk: press your name (and type your PIN, if you have one), and keep the office's work up to date. No fees, no bills, no login. */
export default function Desk() {
  const { app, recheck } = useAuth();
  const pass = useRef(kept()?.pass ?? "");
  const [me, setMe] = useState(kept()?.name ?? "");
  const [list, setList] = useState<Who[] | null>(null);
  const [attend, setAttend] = useState(false);
  const [who, setWho] = useState<Who | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = useCallback((why = "") => { pass.current = ""; keep(null); setMe(""); setWho(null); setPin(""); setError(why); }, []);
  const call = useCallback(async <T,>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const res = await ask(`/desk${path}`, { method, headers: { ...(pass.current ? { "X-Desk": pass.current } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok) { const e = new DeskError(res.status, data?.error ?? "The software could not be reached. Try again."); if (res.status === 401) { if (pass.current) close(e.message); void recheck(); } throw e; }
    return data as T;
  }, [close, recheck]);
  const load = useCallback(() => call<{ people: Who[]; attend: boolean }>("").then((r) => { setList(r.people); setAttend(r.attend); return true; }).catch((e: Error) => { setList(null); setError(e.message); return false; }), [call]);
  useEffect(() => { if (!me) void load(); }, [me, load]);
  // Left open for days: a new PIN, a new name, or a computer that was removed shows here without anyone reloading the page.
  useLive(() => { void recheck(); void load().then((ok) => ok && !list && setError("")); }, !me);
  async function open(p: Who, typed = "") {
    setBusy(true); setError("");
    try { const r = await call<{ pass: string; name: string }>("/open", "POST", { employee_id: p.id, pin: typed }); pass.current = r.pass; keep(r); setMe(r.name); setWho(null); } catch (x) { setError((x as Error).message); } finally { setPin(""); setBusy(false); }
  }
  if (me) return <Board me={me} call={call} onClose={() => close()} />;
  return (
    <div className="login-wrap">
      <div className="card attend-card">
        <BrandMark size={56} /><h1>Who is working?</h1><p className="lede">{app.name}</p>
        {error && <Message kind="error">{error}</Message>}
        {who ? (
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); void open(who, pin); }}>
            <div className="field"><label htmlFor="d-pin">{who.name}, type your PIN</label><input id="d-pin" className="pin" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></div>
            <div className="row" style={{ marginTop: "1rem", gap: "0.6rem" }}><button type="button" onClick={() => { setWho(null); setPin(""); setError(""); }}>Back</button><button className="primary" style={{ flex: 1 }} disabled={busy || pin.length < 4}>Open</button></div>
          </form>
        ) : list && <div className="attend-names">{list.map((p) => <button key={p.id} disabled={busy} onClick={() => { setError(""); if (p.has_pin) setWho(p); else void open(p); }}>{p.name}</button>)}{!list.length && <p className="muted">No employees yet.</p>}</div>}
        {attend && !who && <p style={{ margin: "1rem auto 0" }}><Link to="/attend">Mark attendance</Link></p>}
        {app.version !== __APP_VERSION__ && <p style={{ margin: "1rem auto 0" }}>The software has been updated. <button className="link" onClick={() => location.reload()}>Reload this page</button></p>}
      </div>
    </div>
  );
}

function Board({ me, call, onClose }: { me: string; call: <T>(path: string, method?: string, body?: unknown) => Promise<T>; onClose: () => void }) {
  const [show, setShow] = useState<"work" | "notes">("work");
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [data, setData] = useState<Board | null>(null);
  const [lists, setLists] = useState<Lists>({ docs: [], clients: [] });
  const [work, setWork] = useState<DeskTask | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<{ id: number; name: string } | "any" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(() => call<Board>(`/work?q=${encodeURIComponent(q)}`).then((d) => { setData(d); setError(""); }).catch((e: Error) => setError(e.message)), [call, q]);
  useEffect(() => { void load(); }, [load]);
  useLive(() => void load());
  useEffect(() => { call<Lists>("/lists").then(setLists).catch(() => {}); }, [call]);
  const saved = (m: string) => { setNotice(m); setWork(null); setAdding(false); setNote(null); void load(); };
  const act = (p: Promise<unknown>, m: string) => p.then(() => saved(m)).catch((e: Error) => setError(e.message));
  const open = data?.notes.length ?? 0;
  const [shown, pager] = useList(data?.items ?? []);
  return (
    <main className="desk">
      <PageHead me={me} onAdd={() => setAdding(true)} onNote={() => setNote("any")} onClose={onClose} />
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="row" style={{ marginBottom: "0.8rem" }}>
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: "work", label: "Work" }, { value: "notes", label: `Notes${open ? ` (${open})` : ""}` }]} />
        {show !== "notes" && <div className="search" style={{ flex: "1 1 220px" }}><Icon name="search" /><input type="search" aria-label="Search" placeholder="Client, family, mobile or work" value={text} onChange={(e) => setText(e.target.value)} /></div>}
      </div>
      {show === "notes" ? (
        <div className="card">{data && <NoteList notes={data.notes} showClient onDone={(n) => void act(call(`/notes/${n.id}/done`, "POST", {}), "Note done.")} />}{data && !data.notes.length && <p className="muted" style={{ margin: 0 }}>No open notes.</p>}</div>
      ) : (
        <>
          {shown.map((t) => (
            <section key={t.id} className="card desk-card">
              <div className="row between"><div><strong>{named(t)}</strong>{t.client_phone && <a className="small" href={`tel:+91${t.client_phone}`}> {phoneText(t.client_phone)}</a>}<div>{workName(t)}</div></div><div className="row"><button className="link" onClick={() => setNote({ id: t.client_id, name: t.client_name })}>Note</button><button className="primary" onClick={() => { setNotice(""); setWork(t); }}>Update</button></div></div>
              <p style={{ margin: "0.4rem 0" }}>{t.line}</p>
              {t.docs.length > 0 && t.status !== "done" && <div className="doc-chips">{t.docs.map((d) => <button key={d.id} className={`doc-chip${d.received_on ? " got" : ""}`} title={d.received_on ? `Received ${formatDate(d.received_on)}. Press to undo` : "Press when it is received"} onClick={() => void act(call(`/work/${t.id}/docs/${d.id}`, "PUT", { received: !d.received_on }), `${d.name}: ${d.received_on ? "not received" : "received"}.`)}>{d.name}</button>)}</div>}
              <div style={{ marginTop: "0.5rem" }}><WorkBadges t={t} /></div>
            </section>
          ))}
          {pager}
          {data && !data.items.length && <div className="card empty"><strong>{q ? "Nothing found" : "Nothing open"}</strong>{q ? "" : "Add work with the button above."}</div>}
        </>
      )}
      <ProgressSheet task={work} save={(id, body) => call(`/work/${id}/progress`, "PUT", body)} onClose={() => setWork(null)} onDone={saved} />
      <NoteSheet open={note !== null} client={note === "any" ? null : note} save={(body) => call("/notes", "POST", body)} onClose={() => setNote(null)} onDone={saved} />
      <AddSheet open={adding} lists={lists} save={(body) => call("/work", "POST", body)} onClose={() => setAdding(false)} onDone={saved} />
    </main>
  );
}
function PageHead({ me, onAdd, onNote, onClose }: { me: string; onAdd: () => void; onNote: () => void; onClose: () => void }) {
  return <div className="page-head"><h1>{me}</h1><div className="toolbar"><button onClick={onNote}><Icon name="message" />Note</button><button onClick={onAdd}><Icon name="plus" />Add work</button><button onClick={onClose}><Icon name="logout" />Change person</button></div></div>;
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
    if (!client) return setError("Choose the client from the list. If it is a new client, write a note.");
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
