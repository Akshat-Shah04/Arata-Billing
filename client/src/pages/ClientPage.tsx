import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, downloadFile, qs } from "../api";
import CameSheet from "../components/CameSheet";
import ClientForm from "../components/ClientForm";
import Icon from "../components/Icon";
import LedgerSheet, { type LedgerTarget } from "../components/LedgerSheet";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Papers from "../components/Papers";
import { Avatar, Facts, Figures, More, Row, Rows, type Tone } from "../components/Rows";
import Sheet from "../components/Sheet";
import { statusOf } from "../components/StatusBadge";
import { AskSheet, NoteList, NoteSheet, ProgressSheet, TellSheet } from "../components/WorkParts";
import { useLoad } from "../hooks";
import { dayText, rupees } from "../money";
import { KIND_WORDS, formal, person, phoneText, themOf } from "../people";
import type { BillSummary, Page, Service } from "../types";
import { STATUS_WORDS, STEP_TONE, workName, type ClientStatus, type Task } from "../work";

interface Full extends ClientStatus {
  address: string | null; city: string | null; pan: string | null; gstin: string | null; referred_by: string | null; folder_name: string | null; services: { id: number; name: string }[]; family: { id: number; name: string; formal_title: string | null; phone: string | null }[];
  docs: { name: string; received_on: string }[]; dsc: { id: number; holder: string; expires_on: string; held_by: string | null; expired: boolean }[]; log: { at: string; who: string; what: string; title: string | null }[];
}
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Everything about one client in one place. */
export default function ClientPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: c, error, reload } = useLoad(() => api<Full>(`/status/${id}`), `client|${id}`, true);
  const bills = useLoad(() => api<Page<BillSummary>>(`/bills${qs({ client_id: id, limit: 5 })}`), `bills|${id}`);
  const [work, setWork] = useState<Task | null>(null);
  const [ask, setAsk] = useState<Task | null>(null);
  const [note, setNote] = useState(false);
  const [tell, setTell] = useState<Full | null>(null);
  const [editing, setEditing] = useState(false);
  const [services, setServices] = useState(false);
  const [came, setCame] = useState(false);
  const [history, setHistory] = useState(false);
  const [ledger, setLedger] = useState<LedgerTarget | null>(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const saved = (m?: string) => { if (m) setNotice(m); setProblem(""); setNote(false); setWork(null); setAsk(null); setEditing(false); setServices(false); setCame(false); reload(); };
  if (error) return <Message kind="error">{error}</Message>;
  if (!c) return <p className="muted">Loading…</p>;
  const first = c.work[0];
  const act = (p: Promise<unknown>, m: string) => { setProblem(""); p.then(() => saved(m)).catch((e: Error) => setProblem(e.message)); };
  const remove = () => window.confirm(`Remove ${c.name}?\n\nThe bills stay, and the client can be brought back under Clients, Removed clients.`) && api(`/clients/${c.id}`, { method: "DELETE" }).then(() => navigate("/clients")).catch((e: Error) => setProblem(e.message));
  const facts: [string, React.ReactNode][] = [
    ["Mobile", c.phone ? <a href={`tel:+91${c.phone}`}>{phoneText(c.phone)}</a> : <span className="tone-warn">Missing. Ask for it</span>],
    ["PAN", c.pan ?? <span className="tone-warn">Missing. Ask for it</span>],
    ...(c.gstin ? [["GSTIN", c.gstin] as [string, React.ReactNode]] : []),
    ...(c.email ? [["Email", <a href={`mailto:${c.email}`}>{c.email}</a>] as [string, React.ReactNode]] : []),
    ...(c.file_no ? [["File number", c.file_no] as [string, React.ReactNode]] : []),
    ...(c.address || c.city ? [["Address", [c.address, c.city && !c.address?.toLowerCase().includes(c.city.toLowerCase()) && c.city].filter(Boolean).join("\n")] as [string, React.ReactNode]] : []),
    ...(c.referred_by ? [["Referred by", c.referred_by] as [string, React.ReactNode]] : []),
    ["Services", c.services.length ? c.services.map((s) => s.name).join(", ") : <button type="button" className="link" style={{ padding: 0 }} onClick={() => setServices(true)}>Choose what we do for {themOf(c.title)}</button>],
  ];
  return (
    <>
      <PageHeader title={formal(c)} name={c.name} subtitle={[c.kind && c.kind !== "person" && c.kind !== "firm" && KIND_WORDS[c.kind], c.group_name, phoneText(c.phone)].filter(Boolean).join(", ")}>
        <button onClick={() => setEditing(true)}><Icon name="pencil" />Edit details</button>
        <button onClick={() => setNote(true)}>Note to staff</button>
      </PageHeader>
      {c.is_deleted && <Message kind="warn">This client was removed. <button type="button" className="link" onClick={() => act(api(`/clients/${c.id}/restore`, { method: "POST" }), `${c.name} is back.`)}>Bring back</button></Message>}
      {problem && <Message kind="error">{problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="cols">
        <div>
          <section className="card answer">
            {first ? (
              <>
                <div className="about">{workName(first)}</div>
                <div className="say">{first.status === "client" && first.docs_pending ? `We are waiting for ${first.docs.filter((d) => !d.received_on).map((d) => d.name).join(", ").replace(/, ([^,]*)$/, " and $1")}.` : `${STATUS_WORDS[first.status]}.`}</div>
                {(first.due_on || first.next_step) && <div className="next" style={{ color: first.late ? "var(--danger)" : undefined }}>{[first.due_on && `The last date ${first.late ? "was" : "is"} ${dayText(first.due_on)}.`, first.next_step && `Next: ${first.next_step}${first.next_on ? `, ${dayText(first.next_on)}` : ""}.`].filter(Boolean).join(" ")}</div>}
                <div className="row"><button className="primary" onClick={() => setTell(c)}>Tell {themOf(c.title)}</button><Link className="btn" to={`/work/${first.id}`}>Open this work</Link><button onClick={() => setWork(first)}>Change how it stands</button></div>
              </>
            ) : <><div className="say">No work in hand.</div><div className="row"><Link className="btn primary" to={`/work?add=${c.id}`}>Add work</Link></div></>}
          </section>
          {first && <Papers task={first.id} docs={first.docs} asked={first.asked_on} onChanged={saved} onError={setProblem} onAsk={() => setAsk(first)} />}
          {(c.work.length > 0 || c.done.length > 0) && (
            <Rows title="All work" side={`${c.work.length} open, ${c.done.length} finished`} cw="118px" dw="200px">
              {c.work.map((t) => <Row key={t.id} icon="work" a={workName(t)} b={t.next_step} c={t.due_on ? `Due ${dayText(t.due_on)}` : ""} tone={t.late ? "danger" : STEP_TONE[t.status]} d={STATUS_WORDS[t.status]} to={`/work/${t.id}`} />)}
              {c.done.slice(0, 8).map((t) => <Row key={t.id} icon="tick" a={workName(t)} b={t.ack_no ? `Acknowledgement ${t.ack_no}` : t.bill_no ? `Bill ${t.bill_no}` : t.to_bill ? "Not billed yet" : undefined} c={t.done_on ? dayText(t.done_on) : ""} tone="ok" d="Done" to={`/work/${t.id}`} />)}
            </Rows>
          )}
          {!!bills.data?.items.length && (
            <Rows title="Bills" side={<Link to={`/bills?client_id=${c.id}`}>{bills.data.total > 5 ? `All ${bills.data.total}` : "Open in Bills"}</Link>} cw="130px" dw="150px">
              {bills.data.items.map((b) => { const s = statusOf(b); return <Row key={b.id} icon="bills" a={`Bill ${b.bill_no}`} b={b.items.map((i) => i.description).join(", ")} c={rupees(b.state === "open" ? b.balance_paise : b.total_paise)} tone={s.tone as Tone} d={s.text} to={`/bills/${b.id}`} />; })}
            </Rows>
          )}
          {c.notes.length > 0 && <section className="card"><h2>Notes to staff</h2><NoteList notes={c.notes} onDone={(n) => act(api(`/office/notes/${n.id}/done`, { method: "POST", body: {} }), "Note done.")} /></section>}
        </div>
        <div className="side">
          <Figures items={[{ k: "To pay", v: rupees(c.fees.due_paise), to: `/bills?client_id=${c.id}&status=outstanding` }, { k: "Overdue", v: rupees(c.fees.overdue_paise), bad: c.fees.overdue_paise > 0, to: `/bills?client_id=${c.id}&status=overdue` }, ...(c.advance_paise > 0 ? [{ k: "Advance with us", v: rupees(c.advance_paise), to: "/advances" }] : [])]} />
          <section className="card">
            <div className="side-head"><h2>{c.is_firm ? "Owners and contacts" : "Who may call"}</h2><button type="button" className="small-btn" onClick={() => setEditing(true)}>{c.contacts.length ? "Change" : "Add"}</button></div>
            {!c.contacts.length && <p className="muted" style={{ margin: 0 }}>{c.is_firm ? "Nobody yet. Add an owner, so that a caller is found and messages reach the right person." : "Nobody else."}</p>}
            {c.contacts.map((k) => <div key={k.id} className="person-line"><Avatar name={k.name} small /><div><b>{person(k)}</b>{k.phone && <a href={`tel:+91${k.phone}`}>{phoneText(k.phone)}</a>}<small>{[k.relation, c.is_firm && k.is_main && "messages go here", !k.may_be_told && "don't tell details"].filter(Boolean).join(", ")}</small></div></div>)}
          </section>
          <Facts title="Details" items={facts} act={<button type="button" className="small-btn" onClick={() => setEditing(true)}>Edit</button>} />
          {c.family.length > 0 && <section className="card"><h2>{c.group_name}</h2>{c.family.map((f) => <Link key={f.id} to={`/clients/${f.id}`} className="person-line"><Avatar name={f.name} small /><div><b>{formal(f)}</b><small>{phoneText(f.phone)}</small></div></Link>)}</section>}
          {(c.docs.length > 0 || c.dsc.length > 0) && <Facts title="Kept with us" items={[...c.docs.map((d) => [d.name, `Came on ${dayText(d.received_on)}`] as [string, string]), ...c.dsc.map((d) => [`DSC of ${d.holder}`, `${d.held_by ? `With ${d.held_by}` : "In the office"}, ${d.expired ? "expired" : "valid till"} ${dayText(d.expires_on)}`] as [string, string])]} />}
          <More items={[
            { icon: "door", text: "Came in now", onClick: () => setCame(true) },
            { icon: "plus", text: "Add work", to: `/work?add=${c.id}` },
            { icon: "bills", text: "Make a bill", to: `/bills/new?client_id=${c.id}` },
            { icon: "list", text: "Statement of account", onClick: () => setLedger({ kind: "client", id: c.id, name: c.name }) },
            { icon: "save", text: "Statement in Excel", onClick: () => void downloadFile(`/exports/statement.csv${qs({ client_id: c.id })}`, `statement-${c.name}.csv`).catch((e: Error) => setProblem(e.message)) },
            { icon: "tick", text: "Services we do", onClick: () => setServices(true) },
            { icon: "again", text: "Repeat bills", to: "/repeat-bills" },
            { icon: "clock", text: "Everything that happened", onClick: () => setHistory(true) },
            !c.is_deleted && { icon: "bin", text: "Remove this client", onClick: remove, danger: true },
          ]} />
        </div>
      </div>
      <NoteSheet open={note} client={c} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setNote(false)} onDone={saved} />
      <ProgressSheet task={work} save={(tid, body) => api(`/work/${tid}/progress`, { method: "PUT", body })} onClose={() => setWork(null)} onDone={saved} />
      <AskSheet task={ask} onClose={() => setAsk(null)} onDone={saved} />
      <TellSheet client={tell} onClose={() => setTell(null)} onError={setProblem} onDone={saved} />
      <CameSheet open={came} start={{ id: c.id, name: c.name }} onClose={() => setCame(false)} onDone={saved} />
      <LedgerSheet target={ledger} onClose={() => setLedger(null)} />
      <ClientForm client={editing ? c.id : null} onClose={() => setEditing(false)} onDone={() => saved("Saved. Bills made before keep the details they were made with.")} />
      <ServicesSheet open={services} c={c} onClose={() => setServices(false)} onDone={saved} />
      <Sheet open={history} title="Everything that happened" subtitle={formal(c)} onClose={() => setHistory(false)}>
        <ul className="history">{c.log.map((l, i) => <li key={i}><span className="muted small">{when(l.at)}, {l.who}</span><div>{l.title && <strong>{l.title}: </strong>}{l.what}</div></li>)}{!c.log.length && <li className="muted">Nothing yet.</li>}</ul>
      </Sheet>
    </>
  );
}

function ServicesSheet({ open, c, onClose, onDone }: { open: boolean; c: Full; onClose: () => void; onDone: (m: string) => void }) {
  const services = useLoad(() => (open ? api<{ items: Service[] }>("/services") : Promise.resolve({ items: [] })), `services|${open}`);
  const [chosen, setChosen] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setError(""); setChosen(c.services.map((s) => s.id)); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  async function submit() {
    setBusy(true);
    setError("");
    try { await api(`/status/${c.id}/client`, { method: "PUT", body: { service_ids: chosen } }); onDone("Saved."); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Services we do" subtitle={formal(c)} onClose={onClose} onSubmit={submit} busy={busy}>
      {error && <Message kind="error">{error}</Message>}
      <div className="checks" style={{ gap: "0.7rem" }}>{services.data?.items.filter((s) => s.is_active || chosen.includes(s.id)).map((s) => <label key={s.id} className="check"><input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} /> {s.name}</label>)}</div>
    </Sheet>
  );
}
