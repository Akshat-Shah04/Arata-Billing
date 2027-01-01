import { useState } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import { formatDate, formatRupees, todayISO } from "../money";
import RepeatTag from "./RepeatTag";
import Icon from "./Icon";
import type { Shell } from "./Layout";

/** One client with a bill past its due date, as the menu and the main page need it. */
export interface Dues {
  today: string;
  clients: {
    client_id: number; client_name: string; overdue_paise: number; days_overdue: number; advance_paise: number; last_reminder_on: string | null;
    bills: { bill_no: string; due_date: string | null; overdue: boolean; days_overdue: number; repeat_id: number | null }[];
  }[];
}

const HIDDEN = "dues_alert_hidden_on";
const SHOW = 5;
const wasHidden = () => {
  try {
    return localStorage.getItem(HIDDEN) === todayISO();
  } catch {
    return false; // storage can be blocked; the alert is then simply shown
  }
};

/**
 * The alert at the top of the main page: every client with a bill past its due date, from the day after that date until it
 * is paid. A bill due on the 29th appears on the 30th, marked "New". It can be hidden for the day, and is back the next.
 */
export default function DuesAlert() {
  const { dues } = useOutletContext<Shell>();
  const navigate = useNavigate();
  const [hidden, setHidden] = useState(wasHidden);
  const [all, setAll] = useState(false);
  if (!dues || !dues.clients.length || (hidden && wasHidden())) return null;

  // Clients with a bill that became overdue today come first.
  const isNew = (c: Dues["clients"][number]) => c.bills.some((b) => b.overdue && b.days_overdue === 1);
  const clients = [...dues.clients].sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || b.days_overdue - a.days_overdue);
  const fresh = clients.filter(isNew).length;
  const total = clients.reduce((t, c) => t + c.overdue_paise, 0);
  const shown = all ? clients : clients.slice(0, SHOW);
  return (
    <section className="card flush dues-alert" role="alert" aria-label="Clients with pending dues">
      <div className="dues-head">
        <Icon name="bell" />
        <div className="grow">
          <strong>
            {clients.length} {clients.length === 1 ? "client has" : "clients have"} pending dues of {formatRupees(total)}
          </strong>
          <div className="small">{fresh ? `${fresh} new today: the due date was yesterday.` : "The due date has passed on these bills."}</div>
        </div>
        {clients.length > 1 && (
          <button onClick={() => navigate("/reminders?all=1")}>
            <Icon name="mail" />
            Remind all
          </button>
        )}
        <button
          className="link"
          onClick={() => {
            try {
              localStorage.setItem(HIDDEN, todayISO());
            } catch {
              return; // cannot be remembered, so it stays
            }
            setHidden(true);
          }}
        >
          Hide for today
        </button>
      </div>
      <ul>
        {shown.map((c) => {
          const late = c.bills.filter((b) => b.overdue);
          return (
            <li key={c.client_id}>
              <div className="grow">
                <Link to={`/bills?client_id=${c.client_id}&status=overdue`}>{c.client_name}</Link>
                {isNew(c) && <span className="badge danger" style={{ marginLeft: 8 }}>New</span>} <RepeatTag on={late.some((b) => !!b.repeat_id)} />
                <div className="muted tiny">
                  {late.slice(0, 2).map((b) => `Bill ${b.bill_no}, due ${formatDate(b.due_date!)} (${b.days_overdue} ${b.days_overdue === 1 ? "day" : "days"} ago)`).join("; ")}
                  {late.length > 2 && `; and ${late.length - 2} more`}
                  {c.advance_paise > 0 && ` · has ${formatRupees(c.advance_paise)} advance to use first`}
                  {c.last_reminder_on && ` · reminded ${c.last_reminder_on === dues.today ? "today" : `on ${formatDate(c.last_reminder_on)}`}`}
                </div>
              </div>
              <strong className="num-text">{formatRupees(c.overdue_paise)}</strong>
              <button onClick={() => navigate(`/reminders?client=${c.client_id}`)}>
                <Icon name="message" />
                Remind
              </button>
            </li>
          );
        })}
      </ul>
      {clients.length > SHOW && (
        <button className="link dues-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${clients.length} clients`}
        </button>
      )}
    </section>
  );
}
