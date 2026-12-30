import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import Message from "./Message";

interface Alerts { late: number; soon: number; to_bill: number; dsc: { id: number; holder: string; client_name: string; expires_on: string; expired: boolean }[] }
const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** On the main page: work that is late or due this week, work done but not billed, and DSC tokens about to expire. */
export default function WorkAlert() {
  const { data: a } = useLoad(() => api<Alerts>("/work/alerts"), "work-alerts");
  if (!a) return null;
  const work = [a.late && some(a.late, "piece of work is late", "pieces of work are late"), a.soon && `${a.soon} due within 7 days`].filter(Boolean).join(", ");
  return (
    <>
      {work && <Message kind={a.late ? "error" : "info"}><strong>{work}.</strong> <Link to="/work">Open the list</Link></Message>}
      {a.to_bill > 0 && <Message kind="info"><strong>{some(a.to_bill, "piece of finished work has", "pieces of finished work have")} no bill yet.</strong> <Link to="/work?show=to_bill">Make the {a.to_bill === 1 ? "bill" : "bills"}</Link></Message>}
      {a.dsc.length > 0 && (
        <Message kind={a.dsc.some((d) => d.expired) ? "error" : "info"}>
          <strong>DSC to renew:</strong> {a.dsc.slice(0, 3).map((d) => `${d.holder} (${d.expired ? "expired" : "expires"} ${formatDate(d.expires_on)})`).join(", ")}{a.dsc.length > 3 ? ` and ${a.dsc.length - 3} more` : ""}. <Link to="/work/dsc">DSC register</Link>
        </Message>
      )}
    </>
  );
}
