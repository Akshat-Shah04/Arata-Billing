import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, qs } from "../api";
import { useAuth } from "../auth";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import RemindAll from "../components/RemindAll";
import RepeatTag from "../components/RepeatTag";
import { Figures, More, Row, Rows } from "../components/Rows";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { copyText } from "../copy";
import { useLoad } from "../hooks";
import { dayText, rupees } from "../money";
import { named, person, phoneText, themOf } from "../people";
import { useKept } from "../trail";
import type { Page, Settings } from "../types";
import { whatsappNumber } from "./BillView";

export interface DueBill {
  id: number; bill_no: string; bill_date: string; due_date: string | null; total_paise: number; balance_paise: number;
  overdue: boolean; days_overdue: number; reminders_off: boolean; repeat_id: number | null;
}
export interface DueClient {
  client_id: number; client_name: string; client_title: string | null; to_phone: string | null; client_phone: string | null; client_email: string | null; group_name: string | null; reminders_off: boolean;
  bills: DueBill[]; balance_paise: number; overdue_paise: number; days_overdue: number;
  last_reminder_on: string | null; last_reminder_channel: "email" | "whatsapp" | null; reminders_sent: number; advance_paise: number;
  automatic: string; automatic_bill_ids: number[];
}
export interface Queue {
  items: DueClient[]; today: string; email_on: boolean; mail_configured: boolean;
  last_run: { ran_on: string; sent: number; failed: number; note: string } | null;
  totals: { clients: number; balance_paise: number; overdue_paise: number; overdue_clients: number; next_run: number };
}
interface LogRow {
  id: number; channel: "email" | "whatsapp"; status: "sent" | "opened" | "failed"; automatic: boolean; sent_to: string | null; message: string; error: string | null;
  total_paise: number; created_at: string; client_name: string; client_title: string | null; created_by_name: string | null; bill_nos: string;
}
interface ReminderSettings {
  email_on: boolean; days_before: number; every_days: number; max_per_bill: number; hour: number; skip_sunday: boolean;
  text_unpaid: string; text_overdue: string; default_text_unpaid: string; default_text_overdue: string;
}

const CHANNEL = { email: "Email", whatsapp: "WhatsApp" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;

/** Clients with unpaid bills: remind them on WhatsApp or by email, and see what was sent. */
export default function Reminders() {
  const { user } = useAuth();
  const [tab, setTab] = useKept<"due" | "log">("tab", "due");
  const [show, setShow] = useKept<"all" | "overdue" | "unpaid">("show", "all");
  const [page, setPage] = useKept("page", 1);
  const [size, setSize] = usePageSize();
  const [target, setTarget] = useState<DueClient | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const queue = useLoad(() => api<Queue>("/reminders"), "queue");
  const d = queue.data;
  // "Remind" on another page opens this page with ?client=ID: go straight to that client's message, once.
  const [params, setParams] = useSearchParams();
  const wanted = Number(params.get("client")) || 0;
  useEffect(() => {
    if (params.get("all") && d) { setAllOpen(true); setParams({}, { replace: true }); return; }
    if (!wanted || !d) return;
    const found = d.items.find((c) => c.client_id === wanted);
    if (found) setTarget(found); else setNotice("This client has nothing to pay.");
    setParams({}, { replace: true });
  }, [wanted, params, d, setParams]);
  async function setOff(c: DueClient, off: boolean) {
    setError("");
    try { await api(`/reminders/clients/${c.client_id}`, { method: "PUT", body: { off } }); setNotice(off ? `${named(c)} will not get automatic emails.` : `Reminders are on again for ${named(c)}.`); setTarget(null); queue.reload(); } catch (e) { setError((e as Error).message); }
  }
  const rows = d?.items.filter((c) => show === "all" || (show === "overdue" ? c.overdue_paise > 0 : c.overdue_paise === 0)) ?? [];
  const shown = usePaged(rows, page, size);
  return (
    <>
      <PageHeader title="Reminders" subtitle={d ? `${plural(d.totals.clients, "client")} still to pay. One message covers all of a client's bills.` : " "}>
        <button className="primary" onClick={() => setAllOpen(true)} disabled={!d?.items.length}>Remind all by email</button>
      </PageHeader>
      {notice && <Message kind="notice">{notice}</Message>}
      {(error || queue.error) && <Message kind="error">{error || queue.error}</Message>}
      {d?.last_run?.note && <Message kind="warn">Automatic emails on {dayText(d.last_run.ran_on)}: {plural(d.last_run.sent, "email")} sent, {d.last_run.failed} failed. {d.last_run.note}</Message>}
      <div className="row" style={{ marginBottom: "1.1rem" }}>
        <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: "due", label: "To remind" }, { value: "log", label: "Sent so far" }]} />
        {tab === "due" && <Segmented label="Which clients" value={show} onChange={(v) => { setShow(v); setPage(1); }} options={[{ value: "all", label: "All" }, { value: "overdue", label: "Overdue" }, { value: "unpaid", label: "Not yet due" }]} />}
      </div>
      {tab === "log" ? <Log /> : (
        <div className="cols">
          <div>
            <Rows title="To remind" side="Longest overdue first" cw="118px" dw="176px" empty={!!d && !rows.length} none="Nobody has anything to pay here." foot={<Pager page={page} limit={size} total={rows.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} />}>
              {shown.map((c) => <Row key={c.client_id} name={c.client_name} a={named(c)}
                b={[plural(c.bills.length, "bill"), c.last_reminder_on ? `reminded ${c.last_reminder_on === d!.today ? "today" : dayText(c.last_reminder_on)}` : "not reminded yet", c.advance_paise > 0 && `has ${rupees(c.advance_paise)} advance with us`, !c.to_phone && !c.client_email && "no mobile or email"].filter(Boolean).join(", ")}
                c={rupees(c.balance_paise)} tone={c.overdue_paise > 0 ? "danger" : "info"} d={c.overdue_paise > 0 ? `${plural(c.days_overdue, "day")} overdue` : c.bills[0]?.due_date ? `Due ${dayText(c.bills[0].due_date)}` : "To pay"} to={`/clients/${c.client_id}`} act={<button type="button" className="act" onClick={() => { setNotice(""); setTarget(c); }}>Remind</button>} />)}
            </Rows>
          </div>
          <div className="side">
            {d && <Figures items={[{ k: "Overdue", v: rupees(d.totals.overdue_paise), bad: d.totals.overdue_paise > 0, onClick: () => { setShow("overdue"); setPage(1); } }, { k: "To collect in all", v: rupees(d.totals.balance_paise), onClick: () => { setShow("all"); setPage(1); } }, { k: "Automatic emails", v: d.email_on ? "On" : "Off", ...(user?.role === "admin" ? { onClick: () => setSettingsOpen(true) } : {}) }]} />}
            <More items={[
              user?.role === "admin" && { icon: "again", text: "Automatic emails and wording", onClick: () => setSettingsOpen(true) },
              { icon: "bills", text: "Unpaid bills", to: "/bills?status=outstanding" },
              user?.role === "admin" && { icon: "clock", text: "How old the dues are", to: "/reports/ages" },
            ]} />
          </div>
        </div>
      )}
      <ReminderSheet client={target} emailReady={!!d?.mail_configured} onClose={() => setTarget(null)} onOff={setOff} automaticOn={!!d?.email_on} onDone={(m) => { setTarget(null); setNotice(m); queue.reload(); }} />
      <RemindAll open={allOpen} queue={d} onClose={(sent) => { setAllOpen(false); if (sent) queue.reload(); }} />
      <AutomaticSheet open={settingsOpen} mailReady={!!d?.mail_configured} onClose={() => setSettingsOpen(false)} onSaved={(m) => { setSettingsOpen(false); setNotice(m); queue.reload(); }} />
    </>
  );
}

interface Draft { message: string; subject: string; firm: boolean; people: { id: number; name: string; title: string | null; relation: string | null; phone: string | null; is_main: boolean }[]; phone: string | null }
/** The message for one client: which bills, to whom, and how it goes. It never gives a bill's number. */
function ReminderSheet({ client: c, emailReady, automaticOn, onClose, onDone, onOff }: { client: DueClient | null; emailReady: boolean; automaticOn: boolean; onClose: () => void; onDone: (message: string) => void; onOff: (c: DueClient, off: boolean) => void }) {
  const [ids, setIds] = useState<number[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [contact, setContact] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("91");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!c) return;
    const on = c.bills.filter((b) => !b.reminders_off).map((b) => b.id);
    setIds(on.length ? on : c.bills.map((b) => b.id));
    setContact(null); setDraft(null); setText(""); setTo(c.client_email ?? ""); setError(""); setBusy(false);
    api<Settings>("/settings").then((s) => setCc(s.default_country_code)).catch(() => {});
  }, [c]);
  const key = ids.join(",");
  useEffect(() => {
    if (!c || !ids.length) return;
    let current = true;
    api<Draft>("/reminders/draft", { method: "POST", body: { client_id: c.client_id, bill_ids: ids, contact_id: contact } }).then((r) => { if (current) { setDraft(r); setText(r.message); } }).catch((e: Error) => current && setError(e.message));
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, key, contact]);
  if (!c) return <Sheet open={false} title="" onClose={onClose} children={null} />;
  const chosen = draft?.people.find((p) => p.id === contact) ?? draft?.people.find((p) => p.is_main) ?? draft?.people[0];
  const phone = draft?.phone ?? null;
  const number = whatsappNumber(phone, cc);
  const body = { client_id: c.client_id, bill_ids: ids, message: text };
  const ready = ids.length > 0 && text.trim() !== "";
  async function email() {
    setBusy(true);
    setError("");
    try { const r = await api<{ sent_to: string }>("/reminders/email", { method: "POST", body: { ...body, to: to.trim() } }); onDone(`Reminder emailed to ${r.sent_to}.`); } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  // The link itself opens WhatsApp (so no browser blocks it); this notes it in the records.
  const opened = () => void api("/reminders/whatsapp", { method: "POST", body: { ...body, phone } }).then(() => onDone("WhatsApp opened. Press send there.")).catch((e: Error) => setError(`WhatsApp was opened, but the reminder was not noted: ${e.message}`));
  return (
    <Sheet open wide title={`Remind ${named(c)}`} subtitle={`${rupees(c.balance_paise)} to pay${c.overdue_paise > 0 ? `, ${rupees(c.overdue_paise)} of it overdue` : ""}`} onClose={onClose}>
      {error && <Message kind="error">{error}</Message>}
      {c.advance_paise > 0 && <Message kind="warn">{rupees(c.advance_paise)} of {themOf(c.client_title) === "them" ? "their" : themOf(c.client_title) === "him" ? "his" : "her"} money is with us as an advance. Use it on a bill before asking for more.</Message>}
      {c.bills.length > 1 && (
        <div style={{ marginBottom: "0.9rem" }}><span className="label">Which amounts?</span>
          {c.bills.map((b) => (
            <label key={b.id} className="pick">
              <input type="checkbox" checked={ids.includes(b.id)} onChange={(e) => setIds(c.bills.map((x) => x.id).filter((id) => (id === b.id ? e.target.checked : ids.includes(id))))} />
              <span className="grow">{rupees(b.balance_paise)} <span className="muted">issued {dayText(b.bill_date)}{b.due_date && `, due ${dayText(b.due_date)}`}. Bill {b.bill_no}</span> <RepeatTag on={!!b.repeat_id} /></span>
              {b.overdue && <span className="badge danger">{plural(b.days_overdue, "day")} overdue</span>}
            </label>
          ))}
        </div>
      )}
      {draft && draft.people.length > 1 && draft.firm && <div className="field" style={{ marginBottom: "0.9rem" }}><span className="label">To whom?</span><div className="row" role="group" aria-label="To whom">{draft.people.map((p) => <button type="button" key={p.id} className="small-btn" aria-pressed={chosen?.id === p.id} style={chosen?.id === p.id ? { background: "var(--select)" } : undefined} onClick={() => setContact(p.id)}>{person(p)}{p.relation ? `, ${p.relation.toLowerCase()}` : ""}</button>)}</div></div>}
      <div className="field"><label htmlFor="r-text">Message</label><textarea id="r-text" rows={11} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="row" style={{ marginTop: "0.9rem" }}>
        {ready ? <a className="btn primary" href={`https://wa.me/${number}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" onClick={opened}>Open in WhatsApp</a> : <button type="button" className="primary" disabled>Open in WhatsApp</button>}
        <button type="button" disabled={!ready} onClick={() => copyText(text).then(() => onDone("Words copied. Paste them where you want.")).catch((e: Error) => setError(e.message))}><Icon name="words" />Copy the words</button>
        <span className="muted small">{number ? `Goes to ${phoneText(phone)}` : "No mobile is saved, so WhatsApp will ask for the chat"}</span>
      </div>
      <div className="field" style={{ marginTop: "1.2rem" }}><label htmlFor="r-to">Or by email, with the bill attached</label>
        <div className="row" style={{ flexWrap: "nowrap" }}><input id="r-to" type="email" maxLength={200} placeholder="No email is saved for this client" value={to} onChange={(e) => setTo(e.target.value)} /><button type="button" disabled={!emailReady || busy || !ready || !to.trim()} onClick={() => void email()}>{busy ? "Sending…" : "Send email"}</button></div>
        {!emailReady && <div className="hint">Email is not set up yet. See Settings, Email.</div>}</div>
      {automaticOn && <p className="muted small" style={{ marginTop: "1rem" }}>Automatic email: {c.automatic.toLowerCase()}. <button type="button" className="link" onClick={() => onOff(c, !c.reminders_off)}>{c.reminders_off ? "Switch on for this client" : "Switch off for this client"}</button></p>}
    </Sheet>
  );
}

function Log() {
  const [page, setPage] = useKept("log-page", 1);
  const [size, setSize] = usePageSize();
  const [open, setOpen] = useState<LogRow | null>(null);
  const { data, error } = useLoad(() => api<Page<LogRow>>(`/reminders/log${qs({ page, limit: size })}`), `${page}|${size}`);
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <Rows title="Sent so far" side="Newest first" cw="118px" dw="150px" empty={!!data && !data.items.length} none="No reminders sent yet." foot={data && <Pager page={data.page} limit={size} total={data.total} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} />}>
        {data?.items.map((r) => <Row key={r.id} name={r.client_name} a={named(r)} b={`${new Date(r.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}, ${CHANNEL[r.channel]}, ${r.automatic ? "by itself" : `by ${r.created_by_name}`}${r.error ? `. ${r.error}` : ""}`} c={rupees(r.total_paise)} tone={r.status === "failed" ? "danger" : r.status === "sent" ? "ok" : "neutral"} d={r.status === "failed" ? "Failed" : r.status === "sent" ? "Sent" : "Opened"} onClick={() => setOpen(r)} />)}
      </Rows>
      <Sheet open={open !== null} title={open ? `To ${named(open)}` : ""} subtitle={open ? `${open.sent_to ?? ""}${open.sent_to ? ". " : ""}Bill ${open.bill_nos}` : undefined} onClose={() => setOpen(null)}><div className="pre">{open?.message}</div></Sheet>
    </>
  );
}

/** When automatic emails go out, and the wording used for every reminder. */
function AutomaticSheet({ open, mailReady, onClose, onSaved }: { open: boolean; mailReady: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const [s, setS] = useState<ReminderSettings | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setError("");
    api<ReminderSettings>("/reminders/settings").then(setS).catch((e: Error) => setError(e.message));
  }, [open]);

  async function save() {
    if (!s) return;
    setBusy(true);
    setError("");
    try {
      const { default_text_unpaid: _a, default_text_overdue: _b, ...body } = s;
      await api("/reminders/settings", { method: "PUT", body });
      onSaved(s.email_on ? `Automatic emails are on. They go out from ${hourLabel(s.hour)} each day${s.skip_sunday ? " except Sunday" : ""}.` : "Saved. Automatic emails are off.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const set = (p: Partial<ReminderSettings>) => s && setS({ ...s, ...p });
  const num = (key: "days_before" | "every_days" | "max_per_bill", label: string, hint: string) => (
    <div className="field">
      <label htmlFor={`rs-${key}`}>{label}</label>
      <input id={`rs-${key}`} inputMode="numeric" maxLength={2} value={String(s![key])} onChange={(e) => set({ [key]: Number(e.target.value.replace(/\D/g, "")) })} />
      <div className="hint">{hint}</div>
    </div>
  );
  return (
    <Sheet open={open} wide title="Automatic emails and wording" subtitle="Emails go only to clients with an email address. WhatsApp messages are always sent by you." onClose={onClose} onSubmit={save} submitLabel="Save" busy={busy} submitDisabled={!s}>
      {error && <Message kind="error">{error}</Message>}
      {!mailReady && <Message kind="info">Set up the mail server under Settings → Email before switching this on.</Message>}
      {s && (
        <>
          <label className="check" style={{ marginBottom: "0.9rem" }}>
            <input type="checkbox" checked={s.email_on} disabled={!mailReady && !s.email_on} onChange={(e) => set({ email_on: e.target.checked })} />
            Send reminder emails automatically
          </label>
          <div className="grid">
            {num("days_before", "Before the due date (days)", "One email per bill. 0 sends none.")}
            {num("every_days", "When overdue, every (days)", "Also counted from a WhatsApp reminder.")}
            {num("max_per_bill", "Most overdue emails per bill", "After this, remind them yourself.")}
            <div className="field">
              <label htmlFor="rs-hour">Send from</label>
              <select id="rs-hour" value={s.hour} onChange={(e) => set({ hour: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_x, h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
              <div className="hint">If this PC is off then, they go when it is next on that day.</div>
            </div>
          </div>
          <label className="check" style={{ margin: "0.9rem 0 1.1rem" }}>
            <input type="checkbox" checked={s.skip_sunday} onChange={(e) => set({ skip_sunday: e.target.checked })} />
            No emails on Sunday
          </label>
          {(["overdue", "unpaid"] as const).map((k) => (
            <div className="field" key={k} style={{ marginBottom: "0.85rem" }}>
              <div className="row between">
                <label htmlFor={`rs-${k}`}>{k === "overdue" ? "Wording when a bill is overdue" : "Wording before the due date"}</label>
                {s[`text_${k}`] !== s[`default_text_${k}`] && (
                  <button type="button" className="link tiny" onClick={() => set({ [`text_${k}`]: s[`default_text_${k}`] })}>
                    Use the standard wording
                  </button>
                )}
              </div>
              <textarea id={`rs-${k}`} rows={9} maxLength={2000} value={s[`text_${k}`]} onChange={(e) => set({ [`text_${k}`]: e.target.value })} />
            </div>
          ))}
          <div className="hint muted tiny">
            {"{client}"} is the name with Mr., Mrs. or M/s.; {"{bills}"} the amount, the day it was issued and the due date; {"{payment}"} how to pay, from Settings; {"{amount}"} the total; {"{firm}"} your firm. The bill number is not given.
          </div>
        </>
      )}
    </Sheet>
  );
}
