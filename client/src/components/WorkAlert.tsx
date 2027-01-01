import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import Message from "./Message";

interface Alerts { late: number; soon: number; to_bill: number; stale: number; notes_open: number; notes_late: number; dsc: { id: number; holder: string; client_name: string; expires_on: string; expired: boolean }[] }
const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** On the Bills page, in one box: repeat bills to approve, work not billed, and DSC tokens about to expire. */
export default function WorkAlert() {
  const { data: a } = useLoad(() => api<Alerts>("/work/alerts"), "work-alerts");
  const { data: r } = useLoad(() => api<{ waiting: number }>("/repeat-bills"), "repeats");
  if (!a || !r) return null;
  const lines = [
    r.waiting > 0 && <><strong>{some(r.waiting, "repeat bill is", "repeat bills are")} waiting for your approval.</strong> <Link to="/repeat-bills">Look at {r.waiting === 1 ? "it" : "them"}</Link></>,
    a.to_bill > 0 && <><strong>{some(a.to_bill, "piece of finished work has", "pieces of finished work have")} no bill yet.</strong> <Link to="/work?show=to_bill">Make the {a.to_bill === 1 ? "bill" : "bills"}</Link></>,
    a.dsc.length > 0 && <><strong>DSC to renew:</strong> {a.dsc.slice(0, 3).map((d) => `${d.holder} (${d.expired ? "expired" : "expires"} ${formatDate(d.expires_on)})`).join(", ")}{a.dsc.length > 3 ? ` and ${a.dsc.length - 3} more` : ""}. <Link to="/work/dsc">DSC register</Link></>,
  ].filter(Boolean);
  if (!lines.length) return null;
  return <Message kind={a.dsc.some((d) => d.expired) ? "warn" : "info"}>{lines.map((l, i) => <div key={i} style={{ marginTop: i ? "0.3rem" : 0 }}>{l}</div>)}</Message>;
}
