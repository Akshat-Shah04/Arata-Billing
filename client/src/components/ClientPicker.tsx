import { useEffect, useState } from "react";
import { api, qs } from "../api";
import { useDebounced } from "../hooks";
import type { Client, Page } from "../types";
import { formal, phoneText } from "../people";
import Icon from "./Icon";

export interface Picked { id: number; name: string }

/** Finds a client by name or phone. Shows the chosen one with "Change". */
export default function ClientPicker({ id, value, onChange, disabled }: { id: string; value: Picked | null; onChange: (c: Picked | null) => void; disabled?: boolean }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<Client[] | null>(null);
  const q = useDebounced(text);
  useEffect(() => {
    if (value) return;
    let current = true;
    api<Page<Client>>(`/clients${qs({ q, limit: 6 })}`).then((r) => current && setFound(r.items)).catch(() => current && setFound([]));
    return () => { current = false; };
  }, [q, value]);
  if (value)
    return (
      <div className="chosen">
        <strong>{value.name}</strong>
        {!disabled && <button type="button" className="link" onClick={() => onChange(null)}>Change</button>}
      </div>
    );
  return (
    <>
      <div className="search">
        <Icon name="search" />
        <input id={id} placeholder="Search by name or phone" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="picker" aria-label="Matching clients">
        {found?.map((c) => (
          <button type="button" key={c.id} onClick={() => onChange({ id: c.id, name: formal(c) })}>
            {formal(c)}
            <span className="muted small"> {[phoneText(c.phone), c.city].filter(Boolean).join(", ")}</span>
          </button>
        ))}
        {found?.length === 0 && <div className="muted small" style={{ padding: ".6rem .75rem" }}>No clients found.</div>}
      </div>
    </>
  );
}
