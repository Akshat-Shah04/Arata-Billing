import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, qs } from "../api";
import { useAuth } from "../auth";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager from "../components/Pager";
import Segmented from "../components/Segmented";
import RemindAll from "../components/RemindAll";
import RepeatTag from "../components/RepeatTag";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { formatDate, formatRupees } from "../money";
import type { Page, Settings } from "../types";
import { whatsappNumber } from "./BillView";

export interface DueBill {
  id: number; bill_no: string; bill_date: string; due_date: string | null; total_paise: number; balance_paise: number;
  overdue: boolean; days_overdue: number; reminders_off: boolean; repeat_id: number | null;
}
export interface DueClient {
  client_id: number; client_name: string; client_phone: string | null; client_email: string | null; group_name: string | null; reminders_off: boolean;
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
  total_paise: number; created_at: string; client_name: string; created_by_name: string | null; bill_nos: string;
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
  const [tab, setTab] = useState<"due" | "log">("due");
  const [show, setShow] = useState<"all" | "overdue" | "unpaid">("all");
  const [target, setTarget] = useState<{ client: DueClient; channel: "email" | "whatsapp" } | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const queue = useLoad(() => api<Queue>("/reminders"), "queue");
  const d = queue.data;

  // "Remind" on the main page opens this page with ?client=ID: go straight to that client's message, once.
  const [params, setParams] = useSearchParams();
  const wanted = Number(params.get("client")) || 0;
  useEffect(() => {
    if (params.get("all") && d) {
      setAllOpen(true);
      setParams({}, { replace: true });
      return;
    }
    if (!wanted || !d) return;
    const found = d.items.find((c) => c.client_id === wanted);
    if (found) setTarget({ client: found, channel: "whatsapp" });
    setParams({}, { replace: true });
  }, [wanted, params, d, setParams]);

  async function setOff(c: DueClient, off: boolean) {
    setError("");
    try {
      await api(`/reminders/clients/${c.client_id}`, { method: "PUT", body: { off } });
      setNotice(off ? `${c.client_name} will not get automatic emails.` : `Reminders are on again for ${c.client_name}.`);
      queue.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const rows = d?.items.filter((c) => show === "all" || (show === "overdue" ? c.overdue_paise > 0 : c.overdue_paise === 0)) ?? [];
  return (
    <>
      <PageHeader title="Reminders" subtitle="Clients with unpaid bills. One message covers all of a client's bills.">
        <button className="primary" onClick={() => setAllOpen(true)} disabled={!d?.items.length}>
          <Icon name="mail" />
          Remind all by email
        </button>
        {user?.role === "admin" && (
          <button onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" />
            Automatic emails
          </button>
        )}
      </PageHeader>
      {notice && <Message kind="notice">{notice}</Message>}
      {(error || queue.error) && <Message kind="error">{error || queue.error}</Message>}
      {d?.last_run?.note && <Message kind="warn">Automatic emails on {formatDate(d.last_run.ran_on)}: {plural(d.last_run.sent, "email")} sent, {d.last_run.failed} failed. {d.last_run.note}</Message>}

      {d && (
        <div className="tiles">
          <div className={`tile${d.totals.overdue_paise > 0 ? " alert" : ""}`}>
            <div className="tile-label">Overdue</div>
            <div className="tile-value">{formatRupees(d.totals.overdue_paise)}</div>
            <div className="tile-sub">{plural(d.totals.overdue_clients, "client")}</div>
          </div>
          <div className="tile">
            <div className="tile-label">Unpaid in all</div>
            <div className="tile-value">{formatRupees(d.totals.balance_paise)}</div>
            <div className="tile-sub">{plural(d.totals.clients, "client")}</div>
          </div>
          <div className="tile">
            <div className="tile-label">Automatic emails</div>
            <div className="tile-value">{d.email_on ? "On" : "Off"}</div>
            <div className="tile-sub">
              {d.email_on ? `${plural(d.totals.next_run, "client")} in the next run` : d.mail_configured ? "Switch on with the button above" : "Set up Email in Settings first"}
            </div>
          </div>
        </div>
      )}

      <div className="tabs">
        <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: "due", label: "To remind" }, { value: "log", label: "Sent so far" }]} />
      </div>

      {tab === "log" ? (
        <Log />
      ) : (
        <div className="card flush">
          <div className="filters">
            <Segmented label="Which clients" value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "overdue", label: "Overdue" }, { value: "unpaid", label: "Not yet due" }]} />
          </div>
          <div className="table-wrap">
            <table className="table-report">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Bills</th>
                  <th className="num">Due</th>
                  <th>Last reminder</th>
                  {d?.email_on && <th>Automatic email</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.client_id}>
                    <td>
                      <strong style={{ fontWeight: 600 }}>{c.client_name}</strong>
                      <div className="muted tiny">{[c.client_phone ?? "No mobile number", c.client_email ?? "No email"].join(" · ")}</div>
                    </td>
                    <td>
                      {c.bills.slice(0, 3).map((b) => (
                        <div key={b.id} className="small nowrap">
                          <Link to={`/bills/${b.id}`}>{b.bill_no}</Link>{" "}
                          <RepeatTag on={!!b.repeat_id} />{" "}
                          <span className="muted">{b.overdue ? `${plural(b.days_overdue, "day")} overdue` : b.due_date ? `due ${formatDate(b.due_date)}` : "no due date"}</span>
                        </div>
                      ))}
                      {c.bills.length > 3 && <div className="muted tiny">and {c.bills.length - 3} more</div>}
                    </td>
                    <td className="num">
                      <strong style={{ fontWeight: 600 }}>{formatRupees(c.balance_paise)}</strong>
                      {c.advance_paise > 0 && <div className="tiny" style={{ color: "var(--warn)" }}>has {formatRupees(c.advance_paise)} advance to use first</div>}
                      <div style={{ marginTop: 2 }}>{c.overdue_paise > 0 ? <span className="badge danger">Overdue</span> : <span className="badge info">Unpaid</span>}</div>
                    </td>
                    <td className="nowrap">
                      {c.last_reminder_on ? (
                        <>
                          {c.last_reminder_on === d?.today ? "Today" : formatDate(c.last_reminder_on)}
                          <div className="muted tiny">
                            {CHANNEL[c.last_reminder_channel!]}, {c.reminders_sent} in all
                          </div>
                        </>
                      ) : (
                        <span className="muted">Never</span>
                      )}
                    </td>
                    {d?.email_on && (
                      <td className="nowrap">
                        {c.automatic}
                        <div>
                          <button className="link tiny" style={{ padding: 0, minHeight: 0 }} onClick={() => setOff(c, !c.reminders_off)}>
                            {c.reminders_off ? "Switch on" : "Switch off"}
                          </button>
                        </div>
                      </td>
                    )}
                    <td className="right nowrap">
                      <button className="tinted" onClick={() => setTarget({ client: c, channel: "whatsapp" })}>
                        <Icon name="message" />
                        WhatsApp
                      </button>{" "}
                      <button onClick={() => setTarget({ client: c, channel: "email" })} disabled={!d?.mail_configured} title={d?.mail_configured ? undefined : "Set up Email in Settings first"}>
                        <Icon name="mail" />
                        Email
                      </button>
                    </td>
                  </tr>
                ))}
                {d && !rows.length && (
                  <tr>
                    <td colSpan={6} className="empty-cell">
                      {d.items.length ? "No clients here." : "Every bill is paid. There is no one to remind."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <SendSheet
        target={target}
        onClose={() => setTarget(null)}
        onDone={(m) => {
          setTarget(null);
          setNotice(m);
          queue.reload();
        }}
      />
      <RemindAll
        open={allOpen}
        queue={d}
        onClose={(sent) => {
          setAllOpen(false);
          if (sent) queue.reload();
        }}
      />
      <AutomaticSheet
        open={settingsOpen}
        mailReady={d?.mail_configured ?? false}
        onClose={() => setSettingsOpen(false)}
        onSaved={(m) => {
          setSettingsOpen(false);
          setNotice(m);
          queue.reload();
        }}
      />
    </>
  );
}

/** Choose the bills, read and change the message, then send it. */
function SendSheet({ target, onClose, onDone }: { target: { client: DueClient; channel: "email" | "whatsapp" } | null; onClose: () => void; onDone: (message: string) => void }) {
  const [ids, setIds] = useState<number[]>([]);
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("91");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const c = target?.client;

  useEffect(() => {
    if (!target) return;
    const on = target.client.bills.filter((b) => !b.reminders_off).map((b) => b.id);
    setIds(on.length ? on : target.client.bills.map((b) => b.id));
    setTo(target.client.client_email ?? "");
    setError("");
    setBusy(false);
    api<Settings>("/settings").then((s) => setCc(s.default_country_code)).catch(() => {});
  }, [target]);

  const key = ids.join(",");
  useEffect(() => {
    if (!c || !ids.length) return;
    let current = true;
    api<{ message: string }>("/reminders/draft", { method: "POST", body: { client_id: c.client_id, bill_ids: ids } })
      .then((r) => current && setText(r.message))
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, key]);

  if (!target || !c) return <Sheet open={false} title="" onClose={onClose} children={null} />;
  const number = whatsappNumber(c.client_phone, cc);
  const body = { client_id: c.client_id, bill_ids: ids, message: text };
  const ready = ids.length > 0 && text.trim() !== "";

  async function email() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ sent_to: string }>("/reminders/email", { method: "POST", body: { ...body, to: to.trim() } });
      onDone(`Reminder emailed to ${r.sent_to}.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  // The link itself opens WhatsApp (so no browser blocks it); this notes it in the records.
  function opened() {
    api("/reminders/whatsapp", { method: "POST", body })
      .then(() => onDone(`WhatsApp opened for ${c!.client_name}. Press send there to finish.`))
      .catch((e: Error) => setError(`WhatsApp was opened, but the reminder was not recorded: ${e.message}`));
  }

  return (
    <Sheet
      open
      wide
      title={`Remind ${c.client_name}`}
      subtitle={target.channel === "email" ? "The chosen bills are attached as PDFs (the first five)." : number ? `Opens the chat with +${number} with this message ready. You press send.` : "No mobile number is saved, so WhatsApp will ask you to choose the chat."}
      onClose={onClose}
      onSubmit={target.channel === "email" ? email : undefined}
      submitLabel="Send email"
      busy={busy}
      submitDisabled={!ready || !to.trim()}
    >
      {error && <Message kind="error">{error}</Message>}
      <label style={{ margin: 0 }}>Bills in this reminder</label>
      <div style={{ marginBottom: "0.9rem" }}>
        {c.bills.map((b) => (
          <label key={b.id} className="pick">
            <input type="checkbox" checked={ids.includes(b.id)} onChange={(e) => setIds(c.bills.map((x) => x.id).filter((id) => (id === b.id ? e.target.checked : ids.includes(id))))} />
            <span className="grow">
              {b.bill_no} <RepeatTag on={!!b.repeat_id} /> <span className="muted">dated {formatDate(b.bill_date)}</span>
              {b.overdue && <span className="badge danger" style={{ marginLeft: 6 }}>{plural(b.days_overdue, "day")} overdue</span>}
            </span>
            <span className="num-text">{formatRupees(b.balance_paise)}</span>
          </label>
        ))}
      </div>
      {target.channel === "email" && (
        <div className="field" style={{ marginBottom: "0.85rem" }}>
          <label htmlFor="r-to">Send to</label>
          <input id="r-to" type="email" maxLength={200} placeholder="No email saved for this client" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      )}
      <div className="field">
        <label htmlFor="r-text">Message</label>
        <textarea id="r-text" rows={13} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {target.channel === "whatsapp" && (
        <div style={{ marginTop: "0.9rem" }}>
          {ready ? (
            <a className="btn primary" href={`https://wa.me/${number}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" onClick={opened}>
              <Icon name="message" />
              Open WhatsApp
            </a>
          ) : (
            <button type="button" className="primary" disabled>
              <Icon name="message" />
              Open WhatsApp
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}

function Log() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<LogRow | null>(null);
  const { data, error } = useLoad(() => api<Page<LogRow>>(`/reminders/log${qs({ page })}`), String(page));
  return (
    <div className="card flush">
      {error && <Message kind="error">{error}</Message>}
      <div className="table-wrap">
        <table className="table-report">
          <thead>
            <tr>
              <th>When</th>
              <th>Client</th>
              <th>Bills</th>
              <th className="num">Due then</th>
              <th>Sent by</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.items.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                <td>{r.client_name}</td>
                <td>{r.bill_nos}</td>
                <td className="num">{formatRupees(r.total_paise)}</td>
                <td>
                  {CHANNEL[r.channel]}
                  <div className="muted tiny">{r.automatic ? "Automatic" : r.created_by_name}</div>
                </td>
                <td>
                  {r.status === "failed" ? <span className="badge danger">Failed</span> : <span className={`badge ${r.status === "sent" ? "ok" : "neutral"}`}>{r.status === "sent" ? "Sent" : "Opened"}</span>}
                  {r.error && <div className="tiny" style={{ color: "var(--danger)" }}>{r.error}</div>}
                </td>
                <td className="right">
                  <button className="link" onClick={() => setOpen(r)}>
                    Message
                  </button>
                </td>
              </tr>
            ))}
            {data && !data.items.length && (
              <tr>
                <td colSpan={7} className="empty-cell">
                  No reminders sent yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />}
      <Sheet open={open !== null} title={open ? `Reminder to ${open.client_name}` : ""} subtitle={open?.sent_to ?? undefined} onClose={() => setOpen(null)}>
        <div className="pre small">{open?.message}</div>
      </Sheet>
    </div>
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
            {"{client}"}, {"{amount}"}, {"{bills}"}, {"{payment}"} and {"{firm}"} are filled in for each client. {"{payment}"} is your bank and UPI details from Settings.
          </div>
        </>
      )}
    </Sheet>
  );
}
