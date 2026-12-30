import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { formatRupees } from "../money";
import type { DueClient, Queue } from "../pages/Reminders";
import Message from "./Message";
import Segmented from "./Segmented";
import Sheet from "./Sheet";

type Result = { state: "sending" | "sent" | "failed"; error?: string };
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The bills that go in a client's reminder: all of them, less any that were switched off. */
const billsFor = (c: DueClient) => c.bills.filter((b) => !b.reminders_off);
/** Why a client is not ticked to begin with, or null. */
function heldBack(c: DueClient, today: string): string | null {
  if (!c.client_email) return "No email address";
  if (c.reminders_off || !billsFor(c).length) return "Reminders are switched off";
  if (c.last_reminder_on === today) return "Already reminded today";
  return null;
}

/**
 * One press, one email to each chosen client, about their own bills only, with those bills attached. They go one after
 * another from this window, so it shows how far it has got, can be stopped, and stops by itself if the mailbox refuses.
 */
export default function RemindAll({ open, queue, onClose }: { open: boolean; queue: Queue | null; onClose: (sent: boolean) => void }) {
  const [which, setWhich] = useState<"overdue" | "all">("overdue");
  const [ids, setIds] = useState<Set<number>>(new Set());
  const [clients, setClients] = useState<DueClient[]>([]);
  const [results, setResults] = useState<Record<number, Result>>({});
  const [phase, setPhase] = useState<"choose" | "sending" | "done">("choose");
  const [note, setNote] = useState("");
  const stop = useRef(false);

  const choose = (w: "overdue" | "all", all: DueClient[]) => {
    const list = all.filter((c) => w === "all" || c.overdue_paise > 0);
    setWhich(w);
    setClients(list);
    setIds(new Set(list.filter((c) => !heldBack(c, queue!.today)).map((c) => c.client_id)));
  };
  // Start afresh each time it opens. The list stays as it was while the emails go out.
  useEffect(() => {
    if (!open || !queue) return;
    choose(queue.items.some((c) => c.overdue_paise > 0) ? "overdue" : "all", queue.items);
    setResults({});
    setPhase("choose");
    setNote("");
    stop.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Leaving the page stops the rest.
  useEffect(() => () => { stop.current = true; }, []);

  if (!open || !queue) return <Sheet open={false} title="" onClose={() => {}} children={null} />;
  const chosen = clients.filter((c) => ids.has(c.client_id));
  const count = (s: Result["state"]) => Object.values(results).filter((r) => r.state === s).length;
  const noEmail = clients.filter((c) => !c.client_email);

  async function send() {
    setPhase("sending");
    setNote("");
    let failuresInARow = 0;
    for (const c of chosen) {
      if (stop.current) {
        setNote("Stopped. The clients without a mark were not emailed.");
        break;
      }
      setResults((r) => ({ ...r, [c.client_id]: { state: "sending" } }));
      try {
        // The message is written at the moment of sending, so a bill paid meanwhile is never asked for.
        const body = { client_id: c.client_id, bill_ids: billsFor(c).map((b) => b.id) };
        const { message } = await api<{ message: string }>("/reminders/draft", { method: "POST", body });
        await api("/reminders/email", { method: "POST", body: { ...body, message, to: c.client_email } });
        setResults((r) => ({ ...r, [c.client_id]: { state: "sent" } }));
        failuresInARow = 0;
      } catch (e) {
        setResults((r) => ({ ...r, [c.client_id]: { state: "failed", error: (e as Error).message } }));
        if (++failuresInARow === 3) {
          setNote("Stopped after three failures in a row. Correct the problem shown below, then try again.");
          break;
        }
      }
    }
    setPhase("done");
  }

  const tick = (id: number, on: boolean) =>
    setIds((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <Sheet
      open
      wide
      title="Remind all by email"
      subtitle="Each client gets a separate email about their own bills only, with the bills attached. The wording is the one saved under Automatic emails."
      onClose={() => {
        if (phase === "sending") stop.current = true; // finishes the one in hand, then stops
        else onClose(phase === "done");
      }}
      onSubmit={phase === "choose" ? send : undefined}
      submitLabel={`Send ${plural(chosen.length, "email")}`}
      submitDisabled={!chosen.length || !queue.mail_configured}
    >
      {!queue.mail_configured && (
        <Message kind="warn">
          Email is not set up yet. <Link to="/setup">Set it up step by step</Link>.
        </Message>
      )}
      {phase !== "choose" && (
        <Message kind={note || (phase === "done" && count("failed")) ? "warn" : phase === "done" ? "notice" : "info"}>
          {phase === "sending" ? `Sending: ${count("sent") + count("failed")} of ${chosen.length} done. Keep this window open.` : `${plural(count("sent"), "email")} sent${count("failed") ? `, ${count("failed")} failed` : ""}.`} {note}
          {phase === "sending" && (
            <button type="button" className="link" onClick={() => (stop.current = true)}>
              Stop
            </button>
          )}
        </Message>
      )}
      {phase === "choose" && (
        <div className="row between" style={{ marginBottom: "0.6rem" }}>
          <Segmented label="Which clients" value={which} onChange={(w) => choose(w, queue.items)} options={[{ value: "overdue", label: "Overdue" }, { value: "all", label: "All unpaid" }]} />
          <span className="muted small">
            {chosen.length} of {clients.length} chosen, {formatRupees(chosen.reduce((t, c) => t + billsFor(c).reduce((s, b) => s + b.balance_paise, 0), 0))}
          </span>
        </div>
      )}
      {clients.map((c) => {
        const why = heldBack(c, queue.today);
        const r = results[c.client_id];
        return (
          <label key={c.client_id} className="pick">
            <input type="checkbox" checked={ids.has(c.client_id)} disabled={phase !== "choose" || !c.client_email || !billsFor(c).length} onChange={(e) => tick(c.client_id, e.target.checked)} aria-label={`Remind ${c.client_name}`} />
            <span className="grow">
              {c.client_name} <span className="muted small">{c.client_email ?? ""}</span>
              <div className="muted tiny">
                {plural(billsFor(c).length, "bill")}
                {c.overdue_paise > 0 && `, ${plural(c.days_overdue, "day")} overdue`}
                {why && ` · ${why}`}
              </div>
              {r?.error && <div className="tiny" style={{ color: "var(--danger)" }}>{r.error}</div>}
            </span>
            {r && <span className={`badge ${r.state === "sent" ? "ok" : r.state === "failed" ? "danger" : "info"}`}>{r.state === "sent" ? "Sent" : r.state === "failed" ? "Failed" : "Sending"}</span>}
            <span className="num-text">{formatRupees(c.balance_paise)}</span>
          </label>
        );
      })}
      {!clients.length && <p className="muted">No clients here.</p>}
      {noEmail.length > 0 && phase === "choose" && (
        <p className="muted small" style={{ marginTop: "0.8rem" }}>
          {plural(noEmail.length, "client")} here {noEmail.length === 1 ? "has" : "have"} no email address. Remind them one at a time with the WhatsApp button, or add their email under Clients.
        </p>
      )}
    </Sheet>
  );
}
