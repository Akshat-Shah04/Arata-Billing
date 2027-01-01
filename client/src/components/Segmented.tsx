import type { ReactNode } from "react";
import Glide from "./Glide";

interface Option<T extends string> {
  value: T;
  label: ReactNode;
  /** Spoken name, needed when the label is only an icon. */
  aria?: string;
}

/** A few choices side by side, one of them chosen. */
export default function Segmented<T extends string>({ options, value, onChange, label, icons, disabled }: {
  options: Option<T>[]; value: T | null; onChange: (v: T) => void; label: string; icons?: boolean; disabled?: boolean;
}) {
  return (
    <div className={`segmented${icons ? " icons" : ""}`} role="group" aria-label={label}>
      <Glide />
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} aria-label={o.aria} title={o.aria} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}
