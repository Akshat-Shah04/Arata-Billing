import { rupeesToPaise } from "../money";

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
