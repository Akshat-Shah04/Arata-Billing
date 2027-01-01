import Icon from "../components/Icon";
import { rupeesToPaise, todayISO } from "../money";

export const METHODS: [string, string][] = [["bank_transfer", "Bank transfer"], ["upi", "UPI"], ["cash", "Cash"], ["cheque", "Cheque"], ["other", "Other"]];
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** An amount in rupees, checked while typing. */
export function MoneyField({ id, label, value, onChange, placeholder = "0.00", hint, allowMinus }: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string; allowMinus?: boolean;
}) {
  const bad = value.trim() !== "" && rupeesToPaise(allowMinus ? value.replace(/^\s*-/, "") : value) === null;
  return (
    <div className="field">
      <label htmlFor={id}>{label} (₹)</label>
      <input id={id} inputMode="decimal" maxLength={15} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value.replace(/,/g, ""))} aria-invalid={bad} />
      {bad ? <div className="hint" style={{ color: "var(--danger)" }}>Type an amount such as 12500 or 12500.50</div> : hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export const thisMonth = () => todayISO().slice(0, 7);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shiftMonth = (m: string, by: number) => {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};

export function MonthPicker({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  return (
    <div className="row">
      <button className="icon-only" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
        <Icon name="chevronLeft" />
      </button>
      <strong style={{ minWidth: 130, textAlign: "center" }}>{monthLabel(month)}</strong>
      <button className="icon-only" aria-label="Next month" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))}>
        <Icon name="chevronRight" />
      </button>
    </div>
  );
}
