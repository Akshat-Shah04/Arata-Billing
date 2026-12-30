import { useEffect, useState } from "react";
import { api } from "../api";
import { rupeesToPaise } from "../money";
import Message from "./Message";
import Sheet from "./Sheet";

/** The same bonus for several people in one month, as an amount or a percentage. */
export default function BonusSheet({ open, month, label, people, onClose, onDone }: { open: boolean; month: string; label: string; people: { id: number; name: string }[]; onClose: () => void; onDone: (m: string) => void }) {
  const [who, setWho] = useState<number[]>([]);
  const [how, setHow] = useState<"fixed" | "month" | "year_basic">("fixed");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setWho(people.map((p) => p.id)); setHow("fixed"); setAmount(""); setNote(""); setError(""); } }, [open]);
  const ok = how === "fixed" ? !!rupeesToPaise(amount) : Number(amount) > 0 && Number(amount) <= 1000;
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/payroll/months/${month}/bonus`, { method: "POST", body: { employee_ids: who, how, note, ...(how === "fixed" ? { amount_paise: rupeesToPaise(amount) } : { percent: Number(amount) }) } });
      onDone(`Bonus entered for ${who.length} ${who.length === 1 ? "employee" : "employees"} in ${label}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} title={`Bonus, ${label}`} subtitle="Paid with this month's salary and shown on the payslip. It takes the place of a bonus already typed for the month." onClose={onClose} onSubmit={save} submitLabel="Enter the bonus" busy={busy} submitDisabled={!who.length || !ok}>
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        <div className="field"><label htmlFor="bn-how">How much</label><select id="bn-how" value={how} onChange={(e) => { setHow(e.target.value as typeof how); setAmount(e.target.value === "year_basic" ? "8.33" : ""); }}><option value="fixed">The same amount for each</option><option value="month">% of one month&apos;s salary</option><option value="year_basic">% of a year&apos;s basic salary</option></select></div>
        <div className="field"><label htmlFor="bn-amt">{how === "fixed" ? "Amount (₹)" : "Per cent"}</label><input id="bn-amt" inputMode="decimal" maxLength={12} value={amount} onChange={(e) => setAmount(e.target.value.replace(/,/g, ""))} /></div>
      </div>
      <div className="field" style={{ marginTop: "0.8rem" }}><label htmlFor="bn-note">Name of the bonus (printed on the payslip)</label><input id="bn-note" maxLength={200} placeholder="e.g. Diwali bonus" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="section-label" style={{ marginTop: "0.9rem", paddingLeft: 0 }}>For</div>
      <div className="checks">{people.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={who.includes(p.id)} onChange={(e) => setWho(e.target.checked ? [...who, p.id] : who.filter((x) => x !== p.id))} /> {p.name}</label>)}</div>
      <p className="hint">TDS for the month is worked out again with the bonus in it. Look at the month before finalising.</p>
    </Sheet>
  );
}
