import { useEffect, useState } from "react";
import { fyLabel, fyStartOf, parseFy, todayISO } from "../money";

/** The oldest financial year in the list (2000 = FY 2000-01). Any year from 1990-91 can be typed. */
const FIRST_FY = 2000;
export const YEAR_HINT = "Type the financial year like 2025-26";

/** The list the year boxes suggest from. Put it once on a page that has them. */
export function YearList() {
  const next = fyStartOf(todayISO())! + 1; // next year too, for billing in advance
  return (
    <datalist id="fy-list">
      {Array.from({ length: next - FIRST_FY + 1 }, (_, i) => (
        <option key={i} value={fyLabel(next - i)} />
      ))}
    </datalist>
  );
}

/**
 * A financial year that can be typed (2025-26, 25-26, 2025-2026 or 2025) or picked from the list.
 * `onChange` gets the start year, null when the box is empty, or undefined while the text is not a year.
 */
export default function YearInput({ value, onChange, optional = false, ...rest }: {
  value: number | null | undefined; onChange: (fy: number | null | undefined) => void; optional?: boolean; id?: string; disabled?: boolean; "aria-label"?: string;
}) {
  const [text, setText] = useState(value ? fyLabel(value) : "");
  // Follow a change made elsewhere (the bill's own year, or a copied line), but never rewrite what is being typed.
  useEffect(() => {
    if (value !== undefined) setText((t) => ((t.trim() ? parseFy(t) : null) === value ? t : value ? fyLabel(value) : ""));
  }, [value]);
  const bad = text.trim() ? parseFy(text) === null : !optional;
  return (
    <input
      {...rest}
      list="fy-list"
      maxLength={12}
      placeholder={optional ? "None" : "2025-26"}
      value={text}
      aria-invalid={bad || undefined}
      title={YEAR_HINT}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value.trim() ? (parseFy(e.target.value) ?? undefined) : optional ? null : undefined);
      }}
      onBlur={() => {
        const fy = parseFy(text);
        if (fy !== null) setText(fyLabel(fy));
      }}
    />
  );
}
