import { useState } from "react";
import { api } from "../api";
import { useLoad } from "../hooks";
import { formatDate } from "../money";
import type { Doc } from "../work";
import Icon from "./Icon";
import { Sign } from "./Rows";

interface Service { id: number; name: string; docs: number[] }
/** The papers of one piece of work: press one when it comes, take one off, or add another. */
export default function Papers({ task, title, docs, service, asked, onChanged, onError, onAsk }: { task: number; title?: string; docs: Doc[]; service?: Service | null; asked?: string | null; onChanged: (message?: string) => void; onError: (m: string) => void; onAsk?: () => void }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState(false);
  const known = useLoad(() => (adding ? api<{ items: { id: number; name: string; is_active: boolean; used: number }[] }>("/doc-types") : Promise.resolve({ items: [] })), `docs|${adding}`);
  const wait = docs.filter((d) => !d.received_on).length;
  const run = (p: Promise<unknown>, done?: string) => { setBusy(true); p.then(() => onChanged(done)).catch((e: Error) => onError(e.message)).finally(() => setBusy(false)); };
  const add = (n: string) => { run(api(`/work/${task}/docs`, { method: "POST", body: { name: n, always } }), always && service ? `Every new ${service.name} will ask for ${n}.` : undefined); setName(""); };
  const tips = known.data?.items.filter((d) => d.is_active && !docs.some((x) => x.id === d.id)).sort((a, b) => b.used - a.used).slice(0, 8) ?? [];
  return (
    <section className="card">
      <div className="side-head"><h2>{title ?? "Papers"}</h2><span className="muted small">{!docs.length ? "None needed" : wait ? `${wait} still to come. Press one when it comes` : "All papers are here"}</span></div>
      <div className="sheets">
        {docs.map((d, i) => (
          <div key={d.id} style={{ "--r": `${[-1.6, 1.1, -0.7, 1.7, -1.2][i % 5]}deg` } as React.CSSProperties}>
            <button type="button" className={`sheet-card ${d.received_on ? "got" : "wait"}`} disabled={busy} aria-pressed={!!d.received_on} title={d.received_on ? `Came on ${formatDate(d.received_on)}${d.shared ? ". Kept for all of this client's work" : ""}. Press to undo` : d.also_on ? `Came for ${d.also_on}. Press if the same one is enough here` : "Press when it comes"}
              onClick={() => run(api(`/work/${task}/docs/${d.id}`, { method: "PUT", body: { received: !d.received_on } }))}>
              {d.name}
              <span><Sign tone={d.received_on ? "ok" : "warn"} />{d.received_on ? "Came" : d.also_on ? "Came for other work" : "To come"}</span>
            </button>
            <button type="button" className="drop" aria-label={`${d.name} is not needed`} title="Not needed" disabled={busy} onClick={() => run(api(`/work/${task}/docs/${d.id}`, { method: "DELETE" }))}><Icon name="cancel" /></button>
          </div>
        ))}
        <div><button type="button" className="sheet-card add" aria-expanded={adding} onClick={() => setAdding(!adding)}><Icon name="plus" />Add a paper</button></div>
      </div>
      {adding && (
        <form style={{ marginTop: 20 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) add(name.trim()); }}>
          <div className="row" style={{ flexWrap: "nowrap" }}><input autoFocus aria-label="Name of the paper" placeholder="Name of the paper, for example Salary sheet" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /><button type="submit" className="primary" disabled={busy || !name.trim()}>Add</button></div>
          {service && <label className="check" style={{ marginTop: 10 }}><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /> Ask for it in every new {service.name}</label>}
          {tips.length > 0 && <div className="row" style={{ marginTop: 12 }}><span className="muted small">Used before:</span>{tips.map((t) => <button type="button" className="small-btn" key={t.id} disabled={busy} onClick={() => add(t.name)}>{t.name}</button>)}</div>}
        </form>
      )}
      {wait > 0 && onAsk && <div className="row" style={{ marginTop: 20 }}><button type="button" className="small-btn" onClick={onAsk}><Icon name="message" />Ask for {wait === 1 ? "it" : "them"}{asked ? " again" : ""}</button>{asked && <span className="muted small">Asked on {formatDate(asked)}</span>}</div>}
    </section>
  );
}
