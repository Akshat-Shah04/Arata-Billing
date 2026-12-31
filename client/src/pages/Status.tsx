import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, qs } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import { NoteList, NoteSheet, ProgressSheet, TellSheet, WorkBadges, activePeople } from "../components/WorkParts";
import { useDebounced, useLoad } from "../hooks";
import { formatDate, formatRupees } from "../money";
import { workName, type ClientStatus, type Person, type Task } from "../work";

/** Who may be told, and who should be asked. The first thing to look at while the caller is on the line. */
export function Caller({ c }: { c: ClientStatus }) {
  if (!c.caller) return null;
  const who = `${c.caller.name}${c.caller.relation ? ` (${c.caller.relation})` : ""}`;
  return c.caller.may_be_told ? <Message kind="info">This is the number of <strong>{who}</strong>, who may be told about this client.</Message>
    : <Message kind="warn">This is the number of <strong>{who}</strong>. The client has not agreed that tax or fee details are told to this person.</Message>;
}
export function Handler({ c }: { c: ClientStatus }) {
  if (!c.person) return <span className="muted">Nobody handles this client yet.</span>;
  return <>Handled by <strong>{c.person.name}</strong>{c.person.away && <span className="away"> · away today{c.person.cover_name ? `, ask ${c.person.cover_name}` : ""}</span>}</>;
}
export function Fees({ c }: { c: ClientStatus }) {
  const f = c.fees;
  return <>{f.due_paise > 0 ? <>Fees due <strong>{formatRupees(f.due_paise)}</strong>{f.overdue_paise > 0 && <span className="away"> · {formatRupees(f.overdue_paise)} overdue</span>}</> : "No fees due"}{f.last_paid_on && <span className="muted"> · last paid {formatRupees(f.last_paid_paise)} on {formatDate(f.last_paid_on)}</span>}{c.advance_paise > 0 && <span className="muted"> · advance {formatRupees(c.advance_paise)}</span>}</>;
}

/** The quick status check: type a name or the last digits of the caller's number, and read the answer out. */
export default function StatusPage() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const q = useDebounced(text.trim(), 200);
  const box = useRef<HTMLInputElement>(null);
  const found = useLoad(() => (q.length < 2 ? Promise.resolve(null) : api<{ items: ClientStatus[]; more: boolean }>(`/status${qs({ q })}`)), q);
  const people = useLoad(() => api<{ items: Person[] }>("/office/people"), "people");
  const [note, setNote] = useState<ClientStatus | "any" | null>(null);
  const [tell, setTell] = useState<ClientStatus | null>(null);
  const [work, setWork] = useState<Task | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setParams(q ? { q } : {}, { replace: true }); setNotice(""); setError(""); }, [q, setParams]);
  const items = q.length < 2 ? [] : (found.data?.items ?? []);
  const saved = (m: string) => { setNotice(m); setNote(null); setWork(null); found.reload(); };
  return (
    <div className="status-page">
      <PageHeader title="Status"><button onClick={() => setNote("any")}><Icon name="message" />Note to staff</button></PageHeader>
      <div className="search big"><Icon name="search" /><input ref={box} type="search" autoFocus enterKeyHint="search" autoComplete="off" aria-label="Client's name or mobile" placeholder="Name, family, or last 4 digits of the mobile" value={text} onChange={(e) => setText(e.target.value)} /></div>
      {(error || found.error) && <Message kind="error">{error || found.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      {q.length < 2 && <p className="muted status-hint">Type what you know about the caller. A family&apos;s name shows everyone in it.</p>}
      {q.length >= 2 && found.data && !items.length && !found.loading && <div className="card"><strong>No client found.</strong><p className="muted" style={{ margin: "0.3rem 0 0" }}>Try fewer letters, or the last 4 digits of the mobile. If it is a new client, take the name and number, and send a note to staff.</p></div>}
      {items.map((c) => (
        <section key={c.id} className="card status-card" aria-label={c.name}>
          <div className="row between"><h2><Link to={`/clients/${c.id}`}>{c.name}</Link></h2>{c.phone && <a className="btn" href={`tel:+91${c.phone}`} aria-label={`Call ${c.name}`}>{c.phone}</a>}</div>
          <div className="muted small">{[c.group_name, c.file_no && `File ${c.file_no}`].filter(Boolean).join(" · ")}</div>
          <Caller c={c} />
          <ul className="status-lines">
            {c.work.map((t) => (
              <li key={t.id}>
                <div className="row between"><strong>{workName(t)}</strong><button className="link" onClick={() => setWork(t)}>Update</button></div>
                <p>{t.line}</p>
                <WorkBadges t={t} />{t.doer_name && t.doer_id !== c.person_id && <span className="muted small"> {t.doer_name} does this</span>}
              </li>
            ))}
            {!c.work.length && <li className="muted">No work in hand.</li>}
            {c.done.slice(0, 2).map((t) => <li key={t.id} className="finished"><strong>{workName(t)}</strong><p>{t.line}</p></li>)}
            {c.done.length > 2 && <li className="muted small"><Link to={`/clients/${c.id}`}>{c.done.length - 2} more finished lately</Link></li>}
          </ul>
          <div className="status-foot"><div><Handler c={c} /></div><div><Fees c={c} /></div></div>
          {c.notes.length > 0 && <NoteList notes={c.notes} onDone={(n) => api(`/office/notes/${n.id}/done`, { method: "POST", body: {} }).then(() => saved("Note done.")).catch((e: Error) => setError(e.message))} />}
          <div className="row status-actions"><button className="primary" onClick={() => setNote(c)}><Icon name="message" />Note to staff</button><button onClick={() => { setError(""); setTell(c); }}>Tell the client</button><Link className="btn" to={`/clients/${c.id}`}>Full page</Link></div>
        </section>
      ))}
      {found.data?.more && <p className="muted">More clients match. Type a little more.</p>}
      <NoteSheet open={note !== null} client={note === "any" ? null : note} people={activePeople(people.data?.items)} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setNote(null)} onDone={saved} />
      <ProgressSheet task={work} people={activePeople(people.data?.items)} save={(id, body) => api(`/work/${id}/progress`, { method: "PUT", body })} onClose={() => setWork(null)} onDone={saved} />
      <TellSheet client={tell} onClose={() => setTell(null)} onError={setError} />
    </div>
  );
}
