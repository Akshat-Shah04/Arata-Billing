import { useEffect, useState } from "react";
import { api, qs } from "../api";
import { KIND_WORDS, TITLES, formal, type Kind } from "../people";
import type { Client, Page } from "../types";
import Message from "./Message";
import Sheet from "./Sheet";

type Pick = (typeof TITLES)[number] | Exclude<Kind, "person">;
const FIRMS = (Object.keys(KIND_WORDS) as Kind[]).filter((k): k is Exclude<Kind, "person"> => k !== "person" && k !== "firm");

/** Mr., Mrs., Ms. or the kind of firm for everybody who has none yet. Nothing is guessed from a name. */
export default function TitlesSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (m: string) => void }) {
  const [list, setList] = useState<Client[] | null>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setList(null); setPicks({}); setError("");
    void (async () => {
      try {
        const all: Client[] = [];
        for (let page = 1; page <= 200; page++) { const r = await api<Page<Client>>(`/clients${qs({ page, limit: 100 })}`); all.push(...r.items); if (page * 100 >= r.total) break; }
        setList(all.filter((c) => (c.kind === null || c.kind === "person") ? !c.title : c.kind === "firm"));
      } catch (e) { setError((e as Error).message); }
    })();
  }, [open]);
  const n = Object.keys(picks).length;
  async function save() {
    setBusy(true);
    setError("");
    try {
      const items = Object.entries(picks).map(([id, p]) => ((TITLES as readonly string[]).includes(p) ? { id: Number(id), title: p, kind: "person" } : { id: Number(id), title: null, kind: p }));
      const r = await api<{ changed: number }>("/clients/titles", { method: "PUT", body: { items } });
      onDone(`${r.changed} ${r.changed === 1 ? "client" : "clients"} saved.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} wide title="Add Mr., Mrs. or Ms." subtitle="For people who have none yet, and the kind of firm where it is not known. Messages and lists then name everyone properly." onClose={onClose} onSubmit={save} submitLabel={n ? `Save ${n}` : "Save"} submitDisabled={!n} busy={busy}>
      {error && <Message kind="error">{error}</Message>}
      {!list && !error && <p className="muted">Loading…</p>}
      {list?.length === 0 && <p className="muted">Everyone has one already.</p>}
      <ul className="list">
        {list?.map((c) => (
          <li key={c.id} style={{ alignItems: "center", flexWrap: "wrap" }}>
            <div className="grow"><div className="title">{formal(c)}</div><div className="meta">{[c.group_name, c.city].filter(Boolean).join(", ")}</div></div>
            <div className="row" role="group" aria-label={`For ${c.name}`}>
              {c.kind !== "firm" && TITLES.map((t) => <button type="button" key={t} className={`small-btn${picks[c.id] === t ? " primary" : ""}`} aria-pressed={picks[c.id] === t} onClick={() => setPicks({ ...picks, [c.id]: t })}>{t}</button>)}
              <select aria-label="A firm" style={{ width: 150, minHeight: 38 }} value={picks[c.id] && !(TITLES as readonly string[]).includes(picks[c.id]) ? picks[c.id] : ""} onChange={(e) => { const next = { ...picks }; if (e.target.value) next[c.id] = e.target.value as Pick; else delete next[c.id]; setPicks(next); }}><option value="">{c.kind === "firm" ? "Which kind?" : "A firm…"}</option>{FIRMS.map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}</select>
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
