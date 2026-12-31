import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, qs } from "../api";
import Icon from "../components/Icon";
import LedgerSheet, { type LedgerTarget } from "../components/LedgerSheet";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Sheet from "../components/Sheet";
import { NoteList, NoteSheet, ProgressSheet, TellSheet, WorkBadges, activePeople } from "../components/WorkParts";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import type { Service } from "../types";
import { workName, type ClientStatus, type Contact, type Person, type Task } from "../work";
import { Fees, Handler } from "./Status";

interface Full extends ClientStatus {
  address: string | null; city: string | null; pan: string | null; gstin: string | null; referred_by: string | null; folder_name: string | null; services: { id: number; name: string }[]; family: { id: number; name: string; phone: string | null }[];
  docs: { name: string; received_on: string }[]; dsc: { id: number; holder: string; expires_on: string; held_by: string | null; expired: boolean }[]; log: { at: string; who: string; what: string; title: string | null }[];
}
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Everything about one client in one place. */
export default function ClientPage() {
  const { id } = useParams();
  const { data: c, error, reload } = useLoad(() => api<Full>(`/status/${id}`), `client|${id}`);
  const people = useLoad(() => api<{ items: Person[] }>("/office/people"), "people");
  const [work, setWork] = useState<Task | null>(null);
  const [note, setNote] = useState(false);
  const [tell, setTell] = useState<Full | null>(null);
  const [editing, setEditing] = useState(false);
  const [ledger, setLedger] = useState<LedgerTarget | null>(null);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const saved = (m: string) => { setNotice(m); setProblem(""); setNote(false); setWork(null); setEditing(false); reload(); };
  if (error) return <Message kind="error">{error}</Message>;
  if (!c) return <p className="muted">Loading…</p>;
  const row = (t: Task) => (
    <li key={t.id}><div className="row between"><strong>{workName(t)}</strong><button className="link" onClick={() => setWork(t)}>Update</button></div><p>{t.line}</p><WorkBadges t={t} />{t.doer_name && <span className="muted small"> {t.doer_name}</span>}</li>
  );
  const facts: [string, React.ReactNode][] = [["Mobile", c.phone && <a href={`tel:+91${c.phone}`}>{c.phone}</a>], ["Email", c.email && <a href={`mailto:${c.email}`}>{c.email}</a>], ["PAN", c.pan], ["GSTIN", c.gstin], ["File No.", c.file_no], ["Address", [c.address, c.city].filter(Boolean).join(", ")], ["Referred by", c.referred_by], ["Folder on this PC", c.folder_name && <span className="path">{c.folder_name}</span>]];
  return (
    <>
      <Link className="back" to="/clients"><Icon name="chevronLeft" />Clients</Link>
      <PageHeader title={c.name} subtitle={<>{c.group_name && <>{c.group_name} · </>}<Handler c={c} /></>}>
        <button onClick={() => setNote(true)}><Icon name="message" />Note to staff</button>
        <button onClick={() => setTell(c)}>Tell the client</button>
        <Link className="btn primary" to={`/bills/new?client_id=${c.id}`}><Icon name="plus" />New bill</Link>
      </PageHeader>
      {c.is_deleted && <Message kind="warn">This client is deleted. Restore it under Clients, Show deleted.</Message>}
      {problem && <Message kind="error">{problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="client-grid">
        <div>
          <section className="card"><div className="row between"><h2>Work</h2><Link to={`/work?client_id=${c.id}`}>Open in Work</Link></div>
            <ul className="status-lines">{c.work.map(row)}{!c.work.length && <li className="muted">No work in hand.</li>}</ul>
          </section>
          {c.notes.length > 0 && <section className="card"><h2>Notes to staff</h2><NoteList notes={c.notes} onDone={(n) => api(`/office/notes/${n.id}/done`, { method: "POST", body: {} }).then(() => saved("Note done.")).catch((e: Error) => setProblem(e.message))} /></section>}
          {c.done.length > 0 && <section className="card"><h2>Finished</h2><ul className="status-lines">{(all ? c.done : c.done.slice(0, 5)).map((t) => <li key={t.id} className="finished"><div className="row between"><strong>{workName(t)}</strong>{t.bill_id ? <Link to={`/bills/${t.bill_id}`}>Bill {t.bill_no}</Link> : t.to_bill && <Link to={`/bills/new?task=${t.id}&client_id=${c.id}`}>Make the bill</Link>}</div><p>{t.line}</p></li>)}</ul>{c.done.length > 5 && !all && <button className="link" onClick={() => setAll(true)}>Show all {c.done.length}</button>}</section>}
          <section className="card"><h2>History</h2>
            <ul className="history">{c.log.map((l, i) => <li key={i}><span className="muted small">{when(l.at)}, {l.who}</span><div>{l.title && <strong>{l.title}: </strong>}{l.what}</div></li>)}{!c.log.length && <li className="muted">Nothing yet.</li>}</ul>
          </section>
        </div>
        <div>
          <section className="card"><div className="row between"><h2>Details</h2><Link to={`/clients${qs({ edit: c.id })}`}>Edit</Link></div>
            <dl className="client-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || <span className="muted">Not filled in</span>}</dd></div>)}</dl>
          </section>
          <section className="card"><div className="row between"><h2>Services and contacts</h2><button className="link" onClick={() => setEditing(true)}>Edit</button></div>
            <div className="doc-chips" style={{ marginTop: 0 }}>{c.services.map((s) => <span key={s.id} className="chip">{s.name}</span>)}{!c.services.length && <span className="muted small">No services chosen.</span>}</div>
            <ul className="list">{c.contacts.map((k) => <li key={k.id}><div className="grow"><div className="title">{k.name}{k.relation && <span className="muted"> · {k.relation}</span>}</div><div className="meta">{k.phone && <a href={`tel:+91${k.phone}`}>{k.phone}</a>}</div></div><span className={`badge ${k.may_be_told ? "ok" : "warn"}`}>{k.may_be_told ? "May be told" : "Don't tell details"}</span></li>)}</ul>
          </section>
          <section className="card"><h2>Fees</h2><p><Fees c={c} /></p><div className="row"><Link to={`/bills?client_id=${c.id}`}>Bills</Link><button className="link" onClick={() => setLedger({ kind: "client", id: c.id, name: c.name })}>Ledger</button></div></section>
          {c.family.length > 0 && <section className="card"><h2>{c.group_name}</h2><ul className="list">{c.family.map((f) => <li key={f.id}><div className="grow"><Link to={`/clients/${f.id}`}>{f.name}</Link></div><span className="muted">{f.phone}</span></li>)}</ul></section>}
          {(c.docs.length > 0 || c.dsc.length > 0) && <section className="card"><h2>Papers and DSC</h2>
            <ul className="list">{c.docs.map((d) => <li key={d.name}><div className="grow">{d.name}</div><span className="muted small">received {formatDate(d.received_on)}</span></li>)}{c.dsc.map((d) => <li key={`d${d.id}`}><div className="grow">DSC of {d.holder}<div className="meta">{d.held_by ? `With ${d.held_by}` : "In the office"}</div></div><span className={`badge ${d.expired ? "danger" : "neutral"}`}>{d.expired ? "Expired" : "Until"} {formatDate(d.expires_on)}</span></li>)}</ul></section>}
        </div>
      </div>
      <NoteSheet open={note} client={c} people={activePeople(people.data?.items)} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setNote(false)} onDone={saved} />
      <ProgressSheet task={work} people={activePeople(people.data?.items)} save={(tid, body) => api(`/work/${tid}/progress`, { method: "PUT", body })} onClose={() => setWork(null)} onDone={saved} />
      <TellSheet client={tell} onClose={() => setTell(null)} onError={setProblem} />
      <LedgerSheet target={ledger} onClose={() => setLedger(null)} />
      <OfficeSheet open={editing} c={c} people={activePeople(people.data?.items)} onClose={() => setEditing(false)} onDone={saved} />
    </>
  );
}

type Row = Omit<Contact, "id" | "relation" | "phone"> & { relation: string; phone: string };
function OfficeSheet({ open, c, people, onClose, onDone }: { open: boolean; c: Full; people: Person[]; onClose: () => void; onDone: (m: string) => void }) {
  const services = useLoad(() => (open ? api<{ items: Service[] }>("/services") : Promise.resolve({ items: [] })), `services|${open}`);
  const [person, setPerson] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setError("");
    setPerson(c.person_id ? String(c.person_id) : "");
    setChosen(c.services.map((s) => s.id));
    setRows(c.contacts.map((k) => ({ name: k.name, relation: k.relation ?? "", phone: k.phone ?? "", may_be_told: k.may_be_told })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...p } : r)));
  async function submit() {
    setBusy(true);
    setError("");
    try {
      await api(`/status/${c.id}/client`, { method: "PUT", body: { person_id: person ? Number(person) : null, service_ids: chosen, contacts: rows.filter((r) => r.name.trim() || r.phone.trim()) } });
      onDone("Saved.");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} wide title="Services and contacts" subtitle={c.name} onClose={onClose} onSubmit={submit} busy={busy}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="o-who">Handled by</label><select id="o-who" value={person} onChange={(e) => setPerson(e.target.value)}><option value="">Nobody yet</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="section-label" style={{ paddingLeft: 0, marginTop: "1rem" }}>Services this client takes</div>
      <div className="checks">{services.data?.items.filter((s) => s.is_active || chosen.includes(s.id)).map((s) => <label key={s.id} className="check"><input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} /> {s.name}</label>)}</div>
      <div className="section-label" style={{ paddingLeft: 0, marginTop: "1rem" }}>Who else calls for this client</div>
      {rows.map((r, i) => (
        <div key={i} className="contact-row">
          <input aria-label="Name" placeholder="Name" maxLength={150} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
          <input aria-label="Relation" placeholder="Son, accountant…" maxLength={100} value={r.relation} onChange={(e) => set(i, { relation: e.target.value })} />
          <input aria-label="Mobile" placeholder="Mobile" inputMode="numeric" maxLength={10} value={r.phone} onChange={(e) => set(i, { phone: e.target.value.replace(/\D/g, "") })} />
          <label className="check"><input type="checkbox" checked={r.may_be_told} onChange={(e) => set(i, { may_be_told: e.target.checked })} /> May be told tax and fee details</label>
          <button type="button" className="link danger" onClick={() => setRows(rows.filter((_x, n) => n !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => setRows([...rows, { name: "", relation: "", phone: "", may_be_told: false }])}><Icon name="plus" />Add a contact</button>
    </Sheet>
  );
}
