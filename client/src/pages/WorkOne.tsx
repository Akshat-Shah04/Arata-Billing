import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Papers from "../components/Papers";
import { Facts, More, Steps } from "../components/Rows";
import { AskSheet, NoteSheet, ProgressSheet, TellSheet } from "../components/WorkParts";
import { useLoad } from "../hooks";
import { dayText, todayISO } from "../money";
import { named, themOf } from "../people";
import { STATUS_WORDS, STEPS, STEP_TONE, dueText, workName, type Status, type Task } from "../work";
import { TaskSheet, type DocType } from "./Work";

interface One extends Task { service: { id: number; name: string; docs: number[] } | null; log: { at: string; who: string; what: string }[] }
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });

/** One piece of work: where it stands, its papers, and what happened so far. */
export default function WorkOne() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: t, error, reload } = useLoad(() => api<One>(`/work/${id}`), `work|${id}`, true);
  const docs = useLoad(() => api<{ items: DocType[] }>("/doc-types"), "docs");
  const [moving, setMoving] = useState<Status | "same" | null>(null);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(false);
  const [tell, setTell] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  if (error) return <><PageHeader title="Work" /><Message kind="error">{error}</Message></>;
  if (!t) return <p className="muted">Loading…</p>;
  const saved = (m?: string) => { if (m) setNotice(m); setProblem(""); setMoving(null); setAsking(false); setEditing(false); setNote(false); setTell(false); reload(); };
  const wait = t.docs.filter((d) => !d.received_on);
  return (
    <>
      <PageHeader title={workName(t)} subtitle={<Link to={`/clients/${t.client_id}`}>{named(t)}</Link>}>
        <button onClick={() => setEditing(true)}><Icon name="pencil" />Edit</button>
        {t.to_bill ? <Link className="btn primary" to={`/bills/new?task=${t.id}&client_id=${t.client_id}`}>Make the bill</Link> : t.status !== "done" && <button className="primary" onClick={() => setTell(true)}>Tell {themOf(t.client_title)}</button>}
      </PageHeader>
      {problem && <Message kind="error">{problem}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="cols">
        <div>
          <section className="card">
            <div className="side-head"><h2>Where it stands</h2><span className={`small ${t.late ? "tone-danger" : "muted"}`}>{t.status === "done" ? t.done_on && `Done on ${dayText(t.done_on)}` : t.due_on ? `${dueText(t.due_on, todayISO())}, ${dayText(t.due_on)}` : "No last date"}</span></div>
            <Steps label="Press a step to move the work there" steps={STEPS.map((s) => STATUS_WORDS[s])} now={STEPS.indexOf(t.status)} tone={t.late ? "danger" : STEP_TONE[t.status]} onPick={(i) => setMoving(STEPS[i])} />
            <div className="row between"><span>{t.status === "done" ? (t.ack_no ? `Acknowledgement number ${t.ack_no}` : "Finished.") : t.next_step ? `Next: ${t.next_step}${t.next_on ? `, ${dayText(t.next_on)}` : ""}` : wait.length ? `${wait.length} ${wait.length === 1 ? "paper is" : "papers are"} still to come.` : "Say what comes next, so that anyone can answer a call."}</span><button onClick={() => setMoving("same")}>{t.status === "done" ? "Change" : t.next_step ? "Change what is next" : "Write what is next"}</button></div>
            {t.stale && <div style={{ marginTop: 14 }}><Message kind="warn">Nobody has touched this for {t.days_quiet} days. What it says may no longer be true.</Message></div>}
          </section>
          <Papers task={t.id} docs={t.docs} service={t.service} asked={t.asked_on} onChanged={saved} onError={setProblem} onAsk={t.status !== "done" ? () => setAsking(true) : undefined} />
          <section className="card"><h2>What happened so far</h2><ul className="history">{t.log.map((l, i) => <li key={i}><span className="muted small">{when(l.at)}, {l.who}</span><div>{l.what}</div></li>)}</ul></section>
        </div>
        <div className="side">
          <Facts title="Details" items={[["Client", <Link to={`/clients/${t.client_id}`}>{named(t)}</Link>], ["Last date", t.due_on ? dayText(t.due_on) : "None"], ["Bill", t.bill_id ? <Link to={`/bills/${t.bill_id}`}>{t.bill_no}</Link> : t.no_bill ? "Not needed" : "Not made yet"], ...(t.regular_id ? [["Regular work", "Comes back by itself"] as [string, string]] : []), ...(t.notes ? [["Notes", t.notes] as [string, string]] : [])]} />
          <More items={[
            wait.length > 0 && { icon: "message", text: "Ask for the papers", onClick: () => setAsking(true) },
            { icon: "note", text: "Note to staff", onClick: () => setNote(true) },
            !t.bill_id && !t.no_bill && { icon: "bills", text: "Make the bill", to: `/bills/new?task=${t.id}&client_id=${t.client_id}` },
            { icon: "pencil", text: "Edit this work", onClick: () => setEditing(true) },
            { icon: "bin", text: "Remove this work", danger: true, onClick: () => { if (window.confirm(`Remove “${t.title}” for ${t.client_name}?`)) api(`/work/${t.id}`, { method: "DELETE" }).then(() => navigate("/work", { replace: true })).catch((e: Error) => setProblem(e.message)); } },
          ]} />
        </div>
      </div>
      <ProgressSheet task={moving ? t : null} start={moving && moving !== "same" ? moving : undefined} save={(tid, body) => api(`/work/${tid}/progress`, { method: "PUT", body })} onClose={() => setMoving(null)} onDone={saved} />
      <AskSheet task={asking ? t : null} onClose={() => setAsking(false)} onDone={saved} />
      <NoteSheet open={note} client={{ id: t.client_id, name: t.client_name }} save={(body) => api("/office/notes", { method: "POST", body })} onClose={() => setNote(false)} onDone={saved} />
      <TellSheet client={tell ? { id: t.client_id, name: t.client_name, formal_title: t.client_title } : null} onClose={() => setTell(false)} onError={setProblem} onDone={saved} />
      <TaskSheet task={editing ? t : null} docs={docs.data?.items ?? []} onClose={() => setEditing(false)} onDone={(m) => { if (m === "Removed.") navigate("/work", { replace: true }); else saved(m); }} onDocs={docs.reload} />
    </>
  );
}
