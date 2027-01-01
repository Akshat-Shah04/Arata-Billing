import { useEffect, useState } from "react";
import { api } from "../api";
import { tellChanged, useLoad } from "../hooks";
import { copyText } from "../copy";
import { formatDate } from "../money";
import { formal, named, phoneText } from "../people";
import Icon from "./Icon";
import { whatsappNumber } from "../pages/BillView";
import type { Settings } from "../types";
import { STATUS_KIND, STATUS_WORDS, workName, type DeskTask, type Note, type Status } from "../work";
import Message from "./Message";
import Sheet from "./Sheet";

export function WorkBadges({ t }: { t: DeskTask }) {
  return (
    <span className="badges">
      <span className={`badge ${STATUS_KIND[t.status]}`}>{STATUS_WORDS[t.status]}</span>
      {t.late && <span className="badge danger">Late</span>}
      {t.stale && <span className="badge danger" title="Nobody has touched this, so what it says may no longer be true">Not touched for {t.days_quiet} days</span>}
    </span>
  );
}
export interface ProgressBody { status: Status; next_step: string; next_on: string | null; ack_no: string; note: string; rev?: number }

/** Where a piece of work stands now, and what happens next. The one form for it, in the office and on the staff desk. */
export function ProgressSheet<T extends DeskTask>({ task, start, save, onClose, onDone }: { task: T | null; start?: Status; save: (id: number, body: ProgressBody) => Promise<unknown>; onClose: () => void; onDone: (message: string) => void }) {
  const [f, setF] = useState<ProgressBody>({ status: "todo", next_step: "", next_on: null, ack_no: "", note: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!task) return;
    setError("");
    setF({ status: start ?? task.status, next_step: task.next_step ?? "", next_on: task.next_on, ack_no: task.ack_no ?? "", note: "" });
  }, [task, start]);
  const done = f.status === "done";
  async function submit() {
    setBusy(true);
    setError("");
    try { await save(task!.id, { ...f, rev: task!.rev }); onDone(`${task!.client_name}: ${workName(task!)} is saved.`); } catch (e) { setError((e as Error).message); tellChanged(); } finally { setBusy(false); }
  }
  return (
    <Sheet open={task !== null} title={task ? workName(task) : ""} subtitle={task ? named(task) : undefined} onClose={onClose} onSubmit={submit} busy={busy}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><span className="label" id="p-status">Where does it stand?</span>
        <div className="choices" role="group" aria-labelledby="p-status">{(Object.keys(STATUS_WORDS) as Status[]).map((s) => <button type="button" key={s} aria-pressed={f.status === s} onClick={() => setF({ ...f, status: s })}>{STATUS_WORDS[s]}</button>)}</div>
      </div>
      {done ? (
        <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="p-ack">Acknowledgement number, if there is one</label><input id="p-ack" maxLength={100} value={f.ack_no} onChange={(e) => setF({ ...f, ack_no: e.target.value })} /></div>
      ) : (
        <div className="grid" style={{ marginTop: "0.85rem" }}>
          <div className="field"><label htmlFor="p-next">What happens next?</label><input id="p-next" maxLength={200} placeholder={f.status === "client" ? "e.g. Reminder for the bank statement" : f.status === "dept" ? "e.g. Look at the portal" : "e.g. Prepare the computation"} value={f.next_step} onChange={(e) => setF({ ...f, next_step: e.target.value })} /></div>
          <div className="field"><label htmlFor="p-on">On which day?</label><input id="p-on" type="date" value={f.next_on ?? ""} onChange={(e) => setF({ ...f, next_on: e.target.value || null })} /></div>
        </div>
      )}
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="p-note">Remark for the history (optional)</label><input id="p-note" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
    </Sheet>
  );
}

export interface NoteBody { text: string; client_id: number | null; due_on: string | null }
/** A few words for the staff. On a phone they can be spoken, with the microphone key of the phone's own keyboard. */
export function NoteSheet({ open, client, save, onClose, onDone }: { open: boolean; client: { id: number; name: string } | null; save: (body: NoteBody) => Promise<unknown>; onClose: () => void; onDone: (message: string) => void }) {
  const [f, setF] = useState({ text: "", due: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ text: "", due: "" }); setError(""); } }, [open]);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      await save({ text: f.text, client_id: client?.id ?? null, due_on: f.due || null });
      onDone("Note saved. Everyone sees it on the staff desk.");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Note to staff" subtitle={client ? `About ${client.name}` : undefined} onClose={onClose} onSubmit={submit} submitLabel="Save note" busy={busy} submitDisabled={!f.text.trim()}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="n-text">What should be done?</label><textarea id="n-text" autoFocus rows={4} maxLength={1000} placeholder="e.g. Will send the bank statement on Monday. Call if it does not come." value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></div>
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="n-due">By which day? (optional)</label><input id="n-due" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></div>
    </Sheet>
  );
}

/** Tells the client how their work stands. The software writes the message; a person sends it. */
export function TellSheet({ client, onClose, onError, onDone }: { client: { id: number; name: string; formal_title?: string | null } | null; onClose: () => void; onError: (m: string) => void; onDone: (m: string) => void }) {
  const [m, setM] = useState<{ message: string; phone: string | null } | null>(null);
  const [error, setError] = useState("");
  const org = useLoad(() => api<Settings>("/settings"), "org");
  useEffect(() => {
    setM(null);
    setError("");
    if (client) api<NonNullable<typeof m>>(`/status/${client.id}/message`).then(setM).catch((e: Error) => { onClose(); onError(e.message); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  const number = m ? whatsappNumber(m.phone, org.data?.default_country_code ?? "91") : "";
  const finish = (word: string) => { onClose(); onDone(word); };
  return (
    <Sheet open={client !== null && m !== null} title="Tell the client" subtitle={client ? `${formal(client)}${m?.phone ? `, ${phoneText(m.phone)}` : ""}` : undefined} onClose={onClose}>
      {m && (
        <>
          {error && <Message kind="error">{error}</Message>}
          <div className="field"><label htmlFor="t-text">Read it once before it goes</label><textarea id="t-text" rows={11} maxLength={4000} value={m.message} onChange={(e) => setM({ ...m, message: e.target.value })} /></div>
          <div className="row" style={{ marginTop: "0.9rem" }}>
            {number && <a className="btn primary" href={`https://wa.me/${number}?text=${encodeURIComponent(m.message)}`} target="_blank" rel="noreferrer" onClick={() => finish("WhatsApp opened. Press send there.")}>Open in WhatsApp</a>}
            <button type="button" onClick={() => copyText(m.message).then(() => finish("Words copied. Paste them where you want.")).catch((e: Error) => setError(e.message))}><Icon name="words" />Copy the words</button>
            {!number && <span className="muted small">No mobile number is saved for WhatsApp.</span>}
          </div>
        </>
      )}
    </Sheet>
  );
}

/** Asks a client for the papers still to come. */
export function AskSheet({ task, onClose, onDone }: { task: DeskTask | null; onClose: () => void; onDone: (m: string) => void }) {
  const [m, setM] = useState<{ message: string; phone: string | null; email: string | null; mail_ready: boolean } | null>(null);
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const org = useLoad(() => api<Settings>("/settings"), "org");
  useEffect(() => {
    setM(null);
    setError("");
    if (task) api<NonNullable<typeof m>>(`/work/${task.id}/ask`).then((r) => { setM(r); setTo(r.email ?? ""); }).catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);
  const number = m ? whatsappNumber(m.phone, org.data?.default_country_code ?? "91") : null;
  const post = (body: object) => api(`/work/${task!.id}/ask`, { method: "POST", body });
  async function email() {
    setBusy(true);
    setError("");
    try { await post({ channel: "email", to, message: m!.message }); onDone(`Email sent to ${to}.`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={task !== null} title="Ask for the papers" subtitle={task ? named(task) : undefined} onClose={onClose} onSubmit={email} submitLabel="Send email" busy={busy} submitDisabled={!m || !m.mail_ready || !to.trim()}>
      {error && <Message kind="error">{error}</Message>}
      {m && (
        <>
          <div className="field"><label htmlFor="ask-text">Message</label><textarea id="ask-text" rows={12} maxLength={4000} value={m.message} onChange={(e) => setM({ ...m, message: e.target.value })} /></div>
          <div className="field" style={{ marginTop: "0.7rem" }}><label htmlFor="ask-to">Email</label><input id="ask-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />{!m.mail_ready && <div className="hint">Email is not set up yet (Settings, Email).</div>}</div>
          <div className="row" style={{ marginTop: "0.8rem" }}>
            <button type="button" onClick={() => copyText(m.message).then(() => onDone("Words copied. Paste them where you want.")).catch((e: Error) => setError(e.message))}><Icon name="words" />Copy the words</button>
            {number ? <a className="btn" href={`https://wa.me/${number}?text=${encodeURIComponent(m.message)}`} target="_blank" rel="noreferrer" onClick={() => void post({ channel: "whatsapp", message: m.message }).then(() => onDone("WhatsApp opened. Press send there."))}>Open in WhatsApp</a> : <span className="muted small">No mobile number saved for WhatsApp.</span>}
          </div>
        </>
      )}
    </Sheet>
  );
}

export function NoteList({ notes, onDone, showClient, onClient }: { notes: Note[]; onDone?: (n: Note) => void; showClient?: boolean; onClient?: (id: number) => void }) {
  const today = new Date().toLocaleDateString("en-CA");
  return (
    <ul className="list notes">
      {notes.map((n) => (
        <li key={n.id}>
          <div className="grow">
            {showClient && n.client_name && <div className="title">{onClient && n.client_id ? <button type="button" className="link" style={{ padding: 0, minHeight: 0 }} onClick={() => onClient(n.client_id!)}>{named(n as { client_name: string; client_title: string | null })}</button> : named(n as { client_name: string; client_title: string | null })}</div>}
            <div className="note-text">{n.text}</div>
            <div className="meta">{[`From ${n.made_by}`, formatDate(new Date(n.created_at).toLocaleDateString("en-CA"))].join(", ")}{n.done_at && `. Done by ${n.done_by}${n.answer ? `: ${n.answer}` : ""}`}</div>
          </div>
          {n.due_on && !n.done_at && <span className={`badge ${n.due_on < today ? "danger" : "neutral"}`}>By {formatDate(n.due_on)}</span>}
          {onDone && !n.done_at && <button type="button" onClick={() => onDone(n)}>Done</button>}
        </li>
      ))}
    </ul>
  );
}
