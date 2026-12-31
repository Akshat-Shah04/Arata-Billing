import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import Message from "./Message";

interface Alerts { late: number; soon: number; to_bill: number; stale: number; notes_open: number; notes_late: number; dsc: { id: number; holder: string; client_name: string; expires_on: string; expired: boolean }[] }
const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** On the main page, in one box: repeat bills to approve, late work, work not billed, and DSC tokens about to expire. */
export default function WorkAlert() {
  const { data: a } = useLoad(() => api<Alerts>("/work/alerts"), "work-alerts");
  const { data: r } = useLoad(() => api<{ waiting: number }>("/repeat-bills"), "repeats");
  if (!a || !r) return null;
  const lines = [
    r.waiting > 0 && <><strong>{some(r.waiting, "repeat bill is", "repeat bills are")} waiting for your approval.</strong> <Link to="/repeat-bills">Look at {r.waiting === 1 ? "it" : "them"}</Link></>,
    a.late + a.soon > 0 && <><strong>{[a.late && some(a.late, "piece of work is late", "pieces of work are late"), a.soon && `${a.soon} due within 7 days`].filter(Boolean).join(", ")}.</strong> <Link to="/work">Open the list</Link></>,
    a.stale > 0 && <><strong>{some(a.stale, "piece of work has", "pieces of work have")} not been touched for a week.</strong> <Link to="/office?tab=checks">Look at {a.stale === 1 ? "it" : "them"}</Link></>,
    a.notes_open > 0 && <><strong>{some(a.notes_open, "note to staff is", "notes to staff are")} open{a.notes_late ? `, ${a.notes_late} past the day` : ""}.</strong> <Link to="/office?tab=notes">Open the notes</Link></>,
    a.to_bill > 0 && <><strong>{some(a.to_bill, "piece of finished work has", "pieces of finished work have")} no bill yet.</strong> <Link to="/work?show=to_bill">Make the {a.to_bill === 1 ? "bill" : "bills"}</Link></>,
    a.dsc.length > 0 && <><strong>DSC to renew:</strong> {a.dsc.slice(0, 3).map((d) => `${d.holder} (${d.expired ? "expired" : "expires"} ${formatDate(d.expires_on)})`).join(", ")}{a.dsc.length > 3 ? ` and ${a.dsc.length - 3} more` : ""}. <Link to="/work/dsc">DSC register</Link></>,
  ].filter(Boolean);
  if (!lines.length) return null;
  return <Message kind={a.late > 0 || a.dsc.some((d) => d.expired) ? "warn" : "info"}>{lines.map((l, i) => <div key={i} style={{ marginTop: i ? "0.3rem" : 0 }}>{l}</div>)}</Message>;
}
