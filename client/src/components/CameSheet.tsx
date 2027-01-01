import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, qs } from "../api";
import { copyText } from "../copy";
import { useLoad } from "../hooks";
import { formatDate, todayISO } from "../money";
import { named } from "../people";
import { whatsappNumber } from "../pages/BillView";
import type { Settings } from "../types";
import { WANT_WORDS, workName, type Task, type Visit, type Visits, type Want } from "../work";
import ClientForm from "./ClientForm";
import ClientPicker, { type Picked } from "./ClientPicker";
import Icon, { type IconName } from "./Icon";
import Message from "./Message";
import Segmented from "./Segmented";
import Sheet from "./Sheet";

const ICONS: Record<Want, IconName> = { give: "sheet", ask: "status", pay: "rupee", sign: "pencil", talk: "message", new: "plus" };
/** What is done in a minute is done at once. What needs time is kept for the hours set aside, so that the day's work goes on. */
const SHORT: Want[] = ["give", "ask", "pay", "sign"];
const addDay = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);

/** Somebody is standing at the desk: who, what for, and now or later. */
export default function CameSheet({ open, start, onClose, onDone }: { open: boolean; start?: Picked | null; onClose: () => void; onDone: (message: string, v: Visit) => void }) {
  const navigate = useNavigate();
  const [client, setClient] = useState<Picked | null>(null);
  const [want, setWant] = useState<Want | null>(null);
  const [plan, setPlan] = useState<"now" | "today" | "day">("now");
  const [day, setDay] = useState("");
  const [task, setTask] = useState("");
  const [kept, setKept] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{ v: Visit; message: string; phone: string | null } | null>(null);
  const today = todayISO();
  const info = useLoad(() => (open ? api<Visits>("/visits") : Promise.resolve(null)), `visits|${open}`);
  const work = useLoad(() => (open && client ? api<{ items: Task[] }>(`/work${qs({ client_id: client.id })}`) : Promise.resolve({ items: [] })), `came|${open}|${client?.id}`);
  const org = useLoad(() => api<Settings>("/settings"), "org");
  useEffect(() => { if (open) { setClient(start ?? null); setWant(null); setPlan("now"); setDay(addDay(today, 1)); setTask(""); setKept(""); setNote(""); setError(""); setTold(null); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  const pick = (w: Want) => { setWant(w); setPlan(SHORT.includes(w) ? "now" : "today"); };
  const hours = info.data?.hours_text ?? "the evening";
  const expected = (info.data?.today_later.length ?? 0) + (info.data?.waiting.length ?? 0);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const v = await api<Visit>("/visits", { method: "POST", body: { client_id: client!.id, want, plan: plan === "now" ? "now" : "later", for_on: plan === "day" ? day : null, task_id: task ? Number(task) : null, kept, note } });
      if (plan === "now") {
        onDone(`${named(v)} is on today's list.`, v);
        // These two are done on their own pages.
        if (want === "ask" || want === "give") navigate(`/clients/${v.client_id}`);
        else if (want === "pay") navigate(`/bills?client_id=${v.client_id}&status=outstanding`);
      } else setTold({ v, ...(await api<{ message: string; phone: string | null }>(`/visits/${v.id}/message`)) });
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (told) {
    const number = whatsappNumber(told.phone, org.data?.default_country_code ?? "91");
    const finish = (m: string) => onDone(m, told.v);
    return (
      <Sheet open={open} title={`Kept for ${told.v.for_on <= today ? `today, ${hours}` : formatDate(told.v.for_on)}`} subtitle="Tell them in writing, so that nobody needs to wait in the office." onClose={() => finish("Kept for later.")}>
        {error && <Message kind="error">{error}</Message>}
        <div className="field"><label htmlFor="v-msg">Message</label><textarea id="v-msg" rows={6} value={told.message} onChange={(e) => setTold({ ...told, message: e.target.value })} /></div>
        <div className="row" style={{ marginTop: "0.9rem" }}>
          {number && <a className="btn primary" href={`https://wa.me/${number}?text=${encodeURIComponent(told.message)}`} target="_blank" rel="noreferrer" onClick={() => finish("WhatsApp opened. Press send there.")}>Open in WhatsApp</a>}
          <button type="button" onClick={() => copyText(told.message).then(() => finish("Words copied.")).catch((e: Error) => setError(e.message))}><Icon name="words" />Copy the words</button>
        </div>
      </Sheet>
    );
  }
  return (
    <>
      <Sheet open={open && !adding} title="Someone came in" subtitle="Short things are done now. Longer work is kept for a time, and the day goes on." onClose={onClose} onSubmit={save} submitLabel={plan === "now" ? "Put on today's list" : "Keep the time"} busy={busy} submitDisabled={!client || !want || (plan === "day" && !day)}>
        {error && <Message kind="error">{error}</Message>}
        <div className="field"><label htmlFor="v-client">Who?</label><ClientPicker id="v-client" value={client} onChange={setClient} />{!client && <button type="button" className="link" style={{ paddingLeft: 0, marginTop: 6 }} onClick={() => setAdding(true)}>A new client</button>}</div>
        <div className="field" style={{ marginTop: "1rem" }}><span className="label">What for?</span>
          <div className="choices" role="group" aria-label="What for">{(Object.keys(WANT_WORDS) as Want[]).map((w) => <button type="button" key={w} aria-pressed={want === w} onClick={() => pick(w)}><Icon name={ICONS[w]} />{WANT_WORDS[w]}</button>)}</div>
        </div>
        {want && (
          <>
            <div className="field" style={{ marginTop: "1rem" }}><span className="label">When?</span>
              <Segmented label="When" value={plan} onChange={setPlan} options={[{ value: "now", label: "Now" }, { value: "today", label: `Today, ${hours}` }, { value: "day", label: "Another day" }]} />
              {plan === "today" && expected > 0 && <div className="hint">{expected} {expected === 1 ? "other is" : "others are"} on today&apos;s list.</div>}
              {plan === "day" && <input type="date" aria-label="Which day" style={{ marginTop: 8, maxWidth: 220 }} min={addDay(today, 1)} max={addDay(today, 90)} value={day} onChange={(e) => setDay(e.target.value)} />}
            </div>
            {(work.data?.items.length ?? 0) > 0 && <div className="field" style={{ marginTop: "1rem" }}><label htmlFor="v-task">About which work?</label><select id="v-task" value={task} onChange={(e) => setTask(e.target.value)}><option value="">Not about one of these</option>{work.data!.items.map((t) => <option key={t.id} value={t.id}>{workName(t)}</option>)}</select></div>}
            <div className="grid two" style={{ marginTop: "1rem" }}>
              <div className="field"><label htmlFor="v-kept">Papers left with us</label><input id="v-kept" maxLength={300} placeholder="e.g. Form 16, bank passbook" value={kept} onChange={(e) => setKept(e.target.value)} /></div>
              <div className="field"><label htmlFor="v-note">Remark</label><input id="v-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
            </div>
          </>
        )}
      </Sheet>
      <ClientForm client={open && adding ? "new" : null} onClose={() => setAdding(false)} onDone={(c) => { setAdding(false); setClient({ id: c.id, name: c.name }); if (!want) pick("new"); }} />
    </>
  );
}
