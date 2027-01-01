import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, qs } from "../api";
import CameSheet from "../components/CameSheet";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import { Figures, Row, Rows } from "../components/Rows";
import TodayVisits from "../components/TodayVisits";
import { AskSheet, NoteList, NoteSheet, TellSheet } from "../components/WorkParts";
import { useDebounced, useLoad } from "../hooks";
import { dayText, rupees } from "../money";
import { formal, named, person, phoneText, themOf } from "../people";
import { useKept } from "../trail";
import { STATUS_WORDS, STEP_TONE, dueText, workName, type ClientStatus, type Task, type Visits } from "../work";

/** Whether the caller may be told. The first thing to look at while the caller is on the line. */
export function Caller({ c }: { c: ClientStatus }) {
  if (!c.caller) return null;
  const who = `${person(c.caller)}${c.caller.relation ? ` (${c.caller.relation.toLowerCase()})` : ""}`;
  return c.caller.may_be_told ? <Message kind="info">This is the number of <strong>{who}</strong>, who may be told about this client.</Message>
    : <Message kind="warn">This is the number of <strong>{who}</strong>. The client has not agreed that tax or fee details are told to this person.</Message>;
}
export function Fees({ c }: { c: ClientStatus }) {
  const f = c.fees;
  return <>{f.due_paise > 0 ? <>Fees due <strong>{rupees(f.due_paise)}</strong>{f.overdue_paise > 0 && <span className="away">, {rupees(f.overdue_paise)} overdue</span>}</> : "No fees due"}{f.last_paid_on && <span className="muted">, last paid {rupees(f.last_paid_paise)} on {dayText(f.last_paid_on)}</span>}{c.advance_paise > 0 && <span className="muted">, advance {rupees(c.advance_paise)}</span>}</>;
}

const SHOWN = 6;
const TIPS = ["Type the name", "Read out the answer", "Tell the client in writing, if needed", "Leave a note for staff"];

/** The first page of the day: who is calling, what is due soon, and who came in. */
export default function StatusPage() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const q = useDebounced(text.trim(), 200);
  const searching = q.length >= 2;
  const found = useLoad(() => (searching ? api<{ items: ClientStatus[]; more: boolean }>(`/status${qs({ q })}`) : Promise.resolve(null)), q, true);
  const check = useLoad(() => api<{ today: string; days: number; items: Task[] }>("/office/check"), "check", true);
  const visits = useLoad(() => api<Visits>("/visits"), "visits", true);
  const counts = useLoad(() => api<{ late: number; notes_open: number }>("/work/alerts"), "counts", true);
  const open = useLoad(() => api<{ items: Task[] }>("/work"), "open", true);
  const [page, setPage] = useKept("check-page", 1);
  const [size, setSize] = usePageSize();
  const [came, setCame] = useState(false);
  const [note, setNote] = useState<ClientStatus | "any" | null>(null);
  const [tell, setTell] = useState<ClientStatus | null>(null);
  const [ask, setAsk] = useState<Task | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setParams(q ? { q } : {}, { replace: true }); setNotice(""); setError(""); }, [q, setParams]);
  const items = searching ? (found.data?.items ?? []) : [];
  const due = check.data?.items ?? [];
  const list = usePaged(due, page, size);
  const saved = (m: string) => { setNotice(m); setNote(null); setAsk(null); setCame(false); found.reload(); check.reload(); visits.reload(); counts.reload(); };
  const step = !searching ? 0 : items.length ? 1 : 0;
  return (
    <>
      <PageHeader title="Status" subtitle={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>
        <button className="primary" onClick={() => setCame(true)}>Someone came in</button>
      </PageHeader>
      {(error || found.error || check.error) && <Message kind="error">{error || found.error || check.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="cols">
        <div>
          <div className="search big"><Icon name="search" /><input type="search" autoFocus enterKeyHint="search" autoComplete="off" aria-label="Client's name or mobile" placeholder="Who is calling? Name or mobile" value={text} onChange={(e) => setText(e.target.value)} /></div>
          {searching && found.data && !items.length && !found.loading && <section className="card"><h2>No client found</h2><p className="muted" style={{ margin: 0 }}>Try fewer letters, or the last 4 digits of the mobile. For a new client, take the name and number, and leave a note for staff.</p><div className="row" style={{ marginTop: 14 }}><button onClick={() => setNote("any")}>Note to staff</button></div></section>}
          {items.length === 1 ? <Answer c={items[0]} onTell={() => { setError(""); setTell(items[0]); }} onNote={() => setNote(items[0])} onDone={(n) => api(`/office/notes/${n}/done`, { method: "POST", body: {} }).then(() => saved("Note done.")).catch((e: Error) => setError(e.message))} />
            : items.length > 1 && <Rows title="Which one?" side={found.data?.more ? "More match. Type a little more" : `${items.length} found`} dw="210px" cw="130px">{items.map((c) => { const t = c.work[0]; return <Row key={c.id} name={c.name} a={formal(c)} b={[c.caller && `${person(c.caller)} is calling`, c.group_name, t && workName(t)].filter(Boolean).join(", ") || "No work in hand"} c={phoneText(c.phone)} tone={t ? (t.late ? "danger" : STEP_TONE[t.status]) : "neutral"} d={t ? STATUS_WORDS[t.status] : ""} to={`/clients/${c.id}`} />; })}</Rows>}
          {!searching && (
            <>
              <Rows title="Check" side={check.data ? `Deadlines in the next ${check.data.days} days` : ""} empty={!!check.data && !due.length} none="Nothing is due in these days." cw="104px" dw="188px" foot={due.length > SHOWN && <Pager page={page} limit={size} total={due.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} />}>
                {list.map((t) => <Row key={t.id} name={t.client_name} a={named(t)} b={workName(t)} c={<>{dueText(t.due_on!, check.data!.today)}<small>{dayText(t.due_on!)}</small></>} tone={t.late ? "danger" : STEP_TONE[t.status]} d={STATUS_WORDS[t.status]} to={`/work/${t.id}`} act={t.docs_pending > 0 && t.status !== "done" ? <button type="button" className="act" onClick={() => setAsk(t)}>Ask {themOf(t.client_title)}</button> : undefined} />)}
              </Rows>
              {visits.data && <TodayVisits v={visits.data} onChanged={visits.reload} onError={setError} />}
            </>
          )}
        </div>
        <div className="side">
          <Figures items={[{ k: "Open work", v: open.data?.items.length ?? "–", to: "/work" }, { k: "Late", v: counts.data?.late ?? "–", bad: !!counts.data?.late, to: "/work?show=late" }, { k: "Notes to do", v: counts.data?.notes_open ?? "–", to: "/office?tab=notes" }]} />
          <section className="card"><h2>When a client calls</h2><ol className="call-steps">{TIPS.map((t, i) => <li key={t} className={i === step ? "now" : i < step ? "past" : ""}>{t}</li>)}</ol></section>
        </div>
      </div>
      <CameSheet open={came} onClose={() => setCame(false)} onDone={(m) => saved(m)} />
      <NoteSheet open={note !== null} client={note === "any" ? null : note} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setNote(null)} onDone={saved} />
      <TellSheet client={tell} onClose={() => setTell(null)} onError={setError} onDone={saved} />
      <AskSheet task={ask} onClose={() => setAsk(null)} onDone={saved} />
    </>
  );
}

/** What to read out, in large words. */
function Answer({ c, onTell, onNote, onDone }: { c: ClientStatus; onTell: () => void; onNote: () => void; onDone: (note: number) => void }) {
  const first = c.work[0];
  return (
    <>
      <Caller c={c} />
      <section className="card answer">
        <div className="about">{[formal(c), c.group_name, c.phone && phoneText(c.phone)].filter(Boolean).join(", ")}</div>
        {first ? <><div className="say">{workName(first)}: {STATUS_WORDS[first.status].toLowerCase()}.</div><div className="next" style={{ color: first.late ? "var(--danger)" : undefined }}>{first.line.replace(`${STATUS_WORDS[first.status]}.`, "").trim() || "Nothing is missing."}</div></>
          : <div className="say">No work in hand.</div>}
        {first?.stale && <p className="muted" style={{ marginTop: 10 }}>Nobody has touched this for {first.days_quiet} days. Ask in the office before promising anything.</p>}
        <div className="row">{first && <button className="primary" onClick={onTell}>Tell {themOf(c.title)}</button>}<button onClick={onNote}>Note to staff</button></div>
      </section>
      {(c.work.length > 1 || c.done.length > 0) && <Rows title="All work" side={`${c.work.length} open`} cw="120px" dw="200px">{c.work.map((t) => <Row key={t.id} icon="work" a={workName(t)} b={t.next_step} c={t.due_on ? `Due ${dayText(t.due_on)}` : ""} tone={t.late ? "danger" : STEP_TONE[t.status]} d={STATUS_WORDS[t.status]} to={`/work/${t.id}`} />)}{c.done.slice(0, 3).map((t) => <Row key={t.id} icon="work" a={workName(t)} b={t.ack_no && `Acknowledgement ${t.ack_no}`} c={t.done_on ? dayText(t.done_on) : ""} tone="ok" d="Done" to={`/work/${t.id}`} />)}</Rows>}
      <section className="card"><div className="row between"><span><Fees c={c} /></span><Link className="btn small-btn" to={`/clients/${c.id}`}>Everything about {themOf(c.title)}</Link></div></section>
      {c.notes.length > 0 && <section className="card"><h2>Notes</h2><NoteList notes={c.notes} onDone={(n) => onDone(n.id)} /></section>}
    </>
  );
}
