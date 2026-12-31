import { useEffect, useState } from "react";
import { api } from "../api";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import { whatsappNumber } from "../pages/BillView";
import type { Settings } from "../types";
import { STATUS_KIND, STATUS_WORDS, workName, type DeskTask, type Note, type Person, type Status } from "../work";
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
export interface ProgressBody { status: Status; next_step: string; next_on: string | null; ack_no: string; person_id: number | null; note: string }

/** Where a piece of work stands now, what happens next, and who does it. The one form for it, in the office and on the staff desk. */
export function ProgressSheet<T extends DeskTask>({ task, start, people, save, onClose, onDone }: { task: T | null; start?: Status; people: { id: number; name: string }[]; save: (id: number, body: ProgressBody) => Promise<unknown>; onClose: () => void; onDone: (message: string) => void }) {
  const [f, setF] = useState<ProgressBody>({ status: "todo", next_step: "", next_on: null, ack_no: "", person_id: null, note: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!task) return;
    setError("");
    setF({ status: start ?? task.status, next_step: task.next_step ?? "", next_on: task.next_on, ack_no: task.ack_no ?? "", person_id: task.person_id, note: "" });
  }, [task, start]);
  const done = f.status === "done";
  async function submit() {
    setBusy(true);
    setError("");
    try { await save(task!.id, f); onDone(`${task!.client_name}: ${workName(task!)} is saved.`); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={task !== null} title={task ? workName(task) : ""} subtitle={task?.client_name} onClose={onClose} onSubmit={submit} busy={busy}>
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
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="p-who">Who does it?</label>
        <select id="p-who" value={f.person_id ?? ""} onChange={(e) => setF({ ...f, person_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Whoever handles the client{task && !task.person_id && task.doer_name ? ` (${task.doer_name})` : ""}</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <div className="field" style={{ marginTop: "0.85rem" }}><label htmlFor="p-note">Remark for the history (optional)</label><input id="p-note" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
    </Sheet>
  );
}

export interface NoteBody { text: string; client_id: number | null; person_id: number | null; due_on: string | null }
/** A few words for the staff. On a phone they can be spoken, with the microphone key of the phone's own keyboard. */
export function NoteSheet({ open, client, people, save, onClose, onDone }: { open: boolean; client: { id: number; name: string } | null; people: { id: number; name: string }[]; save: (body: NoteBody) => Promise<Pick<Note, "person_name">>; onClose: () => void; onDone: (message: string) => void }) {
  const [f, setF] = useState({ text: "", person: "", due: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ text: "", person: "", due: "" }); setError(""); } }, [open]);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const n = await save({ text: f.text, client_id: client?.id ?? null, person_id: f.person ? Number(f.person) : null, due_on: f.due || null });
      onDone(n.person_name ? `Note given to ${n.person_name}.` : "Note saved. It is under Office, Notes, for anyone to take up.");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title="Note to staff" subtitle={client ? `About ${client.name}` : undefined} onClose={onClose} onSubmit={submit} submitLabel="Give to staff" busy={busy} submitDisabled={!f.text.trim()}>
      {error && <Message kind="error">{error}</Message>}
      <div className="field"><label htmlFor="n-text">What should be done?</label><textarea id="n-text" autoFocus rows={4} maxLength={1000} placeholder="e.g. Will send the bank statement on Monday. Call if it does not come." value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></div>
      <div className="grid" style={{ marginTop: "0.85rem" }}>
        <div className="field"><label htmlFor="n-who">For</label><select id="n-who" value={f.person} onChange={(e) => setF({ ...f, person: e.target.value })}><option value="">{client ? "Whoever handles the client" : "Anyone"}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="field"><label htmlFor="n-due">By (optional)</label><input id="n-due" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></div>
      </div>
    </Sheet>
  );
}

/** Tells the client how their work stands. The software writes the message; a person presses send in WhatsApp. */
export function TellSheet({ client, onClose, onError }: { client: { id: number; name: string } | null; onClose: () => void; onError: (m: string) => void }) {
  const [m, setM] = useState<{ message: string; phone: string | null } | null>(null);
  const org = useLoad(() => api<Settings>("/settings"), "org");
  useEffect(() => {
    setM(null);
    if (client) api<NonNullable<typeof m>>(`/status/${client.id}/message`).then(setM).catch((e: Error) => { onClose(); onError(e.message); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  const number = m ? whatsappNumber(m.phone, org.data?.default_country_code ?? "91") : "";
  return (
    <Sheet open={client !== null && m !== null} title="Tell the client" subtitle={client?.name} onClose={onClose}>
      {m && (
        <>
          <div className="field"><label htmlFor="t-text">Message. Read it once before sending</label><textarea id="t-text" rows={12} maxLength={4000} value={m.message} onChange={(e) => setM({ ...m, message: e.target.value })} /></div>
          <div style={{ marginTop: "0.8rem" }}>{number ? <a className="btn primary" href={`https://wa.me/${number}?text=${encodeURIComponent(m.message)}`} target="_blank" rel="noreferrer" onClick={onClose}>Open in WhatsApp</a> : <span className="muted small">No mobile number is saved for this client.</span>}</div>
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
            {showClient && n.client_name && <div className="title">{onClient && n.client_id ? <button type="button" className="link" style={{ padding: 0, minHeight: 0 }} onClick={() => onClient(n.client_id!)}>{n.client_name}</button> : n.client_name}</div>}
            <div className="note-text">{n.text}</div>
            <div className="meta">{[n.person_name ? `For ${n.person_name}` : "For anyone", `from ${n.made_by}`, formatDate(new Date(n.created_at).toLocaleDateString("en-CA"))].join(", ")}{n.done_at && `. Done by ${n.done_by}${n.answer ? `: ${n.answer}` : ""}`}</div>
          </div>
          {n.due_on && !n.done_at && <span className={`badge ${n.due_on < today ? "danger" : "neutral"}`}>By {formatDate(n.due_on)}</span>}
          {onDone && !n.done_at && <button type="button" onClick={() => onDone(n)}>Done</button>}
        </li>
      ))}
    </ul>
  );
}
export const activePeople = (l: Person[] | undefined) => (l ?? []).filter((p) => p.active);
