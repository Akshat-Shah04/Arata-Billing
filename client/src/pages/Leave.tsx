import { useState } from "react";
import { api } from "../api";
import Message from "../components/Message";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { fyLabel } from "../money";

interface Balance { quota_days: number; carry_days: number; brought_days: number; brought_typed: boolean; allowed_days: number; used_days: number; left_days: number }
interface Item { employee_id: number; name: string; balance: Balance | null }

/** Paid leave of a financial year: brought in, allowed, used and left. Days come from L in Attendance. */
export default function Leave({ fy, say }: { fy: number; say: (m: string) => void }) {
  const r = useLoad(() => api<{ items: Item[] }>(`/payroll/leave?fy=${fy}`), String(fy));
  const [e, setE] = useState<Item | null>(null);
  const [f, setF] = useState({ quota: "12", carry: "0", brought: "" });
  const [error, setError] = useState("");
  const open = (i: Item) => { setError(""); setE(i); setF(i.balance ? { quota: String(i.balance.quota_days), carry: String(i.balance.carry_days), brought: i.balance.brought_typed ? String(i.balance.brought_days) : "" } : { quota: "12", carry: "0", brought: "" }); };
  const days = (n: number) => (n % 1 ? n.toFixed(1) : String(n));
  const field = (k: keyof typeof f, label: string, hint: string) => <div className="field"><label htmlFor={`l-${k}`}>{label}</label><input id={`l-${k}`} type="number" min={0} max={366} step={0.5} value={f[k]} onChange={(x) => setF({ ...f, [k]: x.target.value })} /><div className="hint">{hint}</div></div>;
  return (
    <>
      {r.error && <Message kind="error">{r.error}</Message>}
      <div className="card flush"><div className="table-wrap"><table>
        <thead><tr><th>Employee</th><th className="num">Brought in</th><th className="num">Allowed</th><th className="num">Used</th><th className="num">Left</th><th /></tr></thead>
        <tbody>
          {r.data?.items.map((i) => (
            <tr key={i.employee_id}>
              <td>{i.name}</td>
              {i.balance ? <><td className="num">{days(i.balance.brought_days)}</td><td className="num">{days(i.balance.allowed_days)}</td><td className="num">{days(i.balance.used_days)}</td><td className="num"><strong style={i.balance.left_days < 0 ? { color: "var(--danger)" } : undefined}>{days(i.balance.left_days)}</strong>{i.balance.left_days < 0 && <div className="tiny" style={{ color: "var(--danger)" }}>more than allowed</div>}</td></> : <td colSpan={4} className="muted">Not set</td>}
              <td className="right"><button className="link" onClick={() => open(i)}>{i.balance ? "Change" : "Set leave"}</button></td>
            </tr>
          ))}
          {r.data && !r.data.items.length && <tr><td colSpan={6} className="empty-cell">No one was employed in FY {fyLabel(fy)}.</td></tr>}
        </tbody>
      </table></div></div>
      <p className="section-foot" style={{ marginTop: 0 }}>FY {fyLabel(fy)}, from April to March. A day marked L in Attendance uses one day. Someone who joined during the year gets the share for the months left. Leave does not change the salary by itself.</p>
      <Sheet open={e !== null} title={`Paid leave, ${e?.name ?? ""}`} subtitle={`From FY ${fyLabel(fy)} until you change it`} onClose={() => setE(null)}
        onSubmit={() => void api(`/payroll/leave/${e!.employee_id}`, { method: "PUT", body: { fy, quota_days: Number(f.quota), carry_days: Number(f.carry || 0), brought_days: f.brought === "" ? null : Number(f.brought) } }).then(() => { setE(null); say("Leave saved."); r.reload(); }).catch((x: Error) => setError(x.message))} submitDisabled={f.quota === ""}>
        {error && <Message kind="error">{error}</Message>}
        <div className="grid">
          {field("quota", "Days allowed in a year", "For a full year.")}
          {field("carry", "Carry forward at most", "Unused days that go to the next year. 0: none.")}
          {field("brought", "Brought in at the start", "Blank: worked out from the year before.")}
        </div>
      </Sheet>
    </>
  );
}
