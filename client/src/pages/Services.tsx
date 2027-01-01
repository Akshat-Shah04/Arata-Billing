import { useEffect, useState } from "react";
import { api } from "../api";
import Icon, { type IconName } from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import { Figures, More, Row, Rows } from "../components/Rows";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { dayText, paiseToInput, rupees, rupeesToPaise } from "../money";
import type { Service } from "../types";

/** What a service is about decides its icon. */
const ABOUT: [RegExp, IconName][] = [[/tds|tcs/i, "slice"], [/gst/i, "percent"], [/audit/i, "shield"], [/notice|appeal|scrutiny|demand|rectif/i, "reply"], [/account|book|tally/i, "book"], [/pf|esi|payroll|salar/i, "clients"], [/dsc|digital/i, "token"], [/company|llp|roc|mca|incorpor|partnership|deed/i, "firm"], [/loan|project|finance|bank/i, "accounts"], [/certificate|15c|valuation/i, "filed"], [/regist|pan\b/i, "pencil"], [/advice|consult|plan/i, "message"], [/invest|insur|mutual/i, "rise"], [/income|itr|return/i, "filed"]];
export const serviceIcon = (name: string): IconName => ABOUT.find(([re]) => re.test(name))?.[1] ?? "services";

const EMPTY = { name: "", description: "", price: "", is_active: true, docs: [] as number[], repeats: false };
interface DocType { id: number; name: string; is_active: boolean }

export default function Services() {
  const [all, setAll] = useState(false);
  const { data, error, reload } = useLoad(() => api<{ items: Service[] }>("/services?include_inactive=true"), "services");
  const docs = useLoad(() => api<{ items: DocType[] }>("/doc-types"), "docs");
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const on = data?.items.filter((s) => s.is_active) ?? [], off = data?.items.filter((s) => !s.is_active) ?? [];
  const papers = (s: Service) => s.docs.length ? `${s.docs.length} ${s.docs.length === 1 ? "paper" : "papers"} asked for` : "No papers chosen";
  const line = (s: Service) => <Row key={s.id} icon={serviceIcon(s.name)} a={s.name} b={[s.description?.split("\n")[0], papers(s), s.was[0] && `was ${rupees(s.was[0].price_paise)} until ${dayText(s.was[0].until_on)}`].filter(Boolean).join(", ")} c={rupees(s.price_paise)} tone={!s.is_active ? "neutral" : s.repeats_other_fee ? "warn" : "ok"} d={!s.is_active ? "Switched off" : s.repeats_other_fee ? `${s.repeats_other_fee} repeat ${s.repeats_other_fee === 1 ? "bill has" : "bills have"} another fee` : "In use"} onClick={() => { setNotice(""); setEditing(s); }} />;
  return (
    <>
      <PageHeader title="Services" subtitle="What you bill for, the usual fee, and the papers each one needs."><button className="primary" onClick={() => { setNotice(""); setEditing("new"); }}>Add a service</button></PageHeader>
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="cols">
        <div>
          <Rows title="Services" side="Press one to change it" cw="118px" dw="190px" empty={!!data && !on.length} none="No services yet. Add the work you do, and bills fill in the fee by themselves.">{on.map(line)}</Rows>
          {all && <Rows title="Switched off" side="Not offered on new bills" cw="118px" dw="190px" empty={!off.length} none="None.">{off.map(line)}</Rows>}
        </div>
        <div className="side">
          <Figures items={[{ k: "Services", v: on.length }, { k: "Switched off", v: off.length, onClick: () => setAll(!all) }]} />
          <More items={[{ icon: "sheet", text: "List of papers", to: "/work" }, { icon: "again", text: "Repeat bills", to: "/repeat-bills" }, { icon: "undo", text: all ? "Hide the ones switched off" : "Show the ones switched off", onClick: () => setAll(!all) }]} />
        </div>
      </div>
      <ServiceSheet service={editing} docs={docs.data?.items ?? []} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); reload(); }} onDocs={docs.reload} />
    </>
  );
}

function ServiceSheet({ service, docs, onClose, onDone, onDocs }: { service: Service | "new" | null; docs: DocType[]; onClose: () => void; onDone: (m: string) => void; onDocs: () => void }) {
  const old = service !== null && service !== "new" ? service : null;
  const [f, setF] = useState(EMPTY);
  const [paper, setPaper] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (service === null) return;
    setError(""); setPaper("");
    setF(old ? { name: old.name, description: old.description ?? "", price: paiseToInput(old.price_paise).replace(/\.00$/, ""), is_active: old.is_active, docs: old.docs, repeats: false } : EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);
  const price = rupeesToPaise(f.price.replace(/,/g, ""));
  const changed = old !== null && price !== null && price !== old.price_paise;
  async function addPaper() {
    setError("");
    try {
      const known = docs.find((d) => d.name.toLowerCase() === paper.trim().toLowerCase());
      const id = known?.id ?? (await api<DocType>("/doc-types", { method: "POST", body: { name: paper.trim(), shared: false } })).id;
      setF({ ...f, docs: [...new Set([...f.docs, id])] }); setPaper("");
      if (!known) onDocs();
    } catch (e) { setError((e as Error).message); }
  }
  async function save() {
    if (price === null) return setError("The fee must be an amount like 2500 or 2500.50");
    setBusy(true);
    setError("");
    try {
      const s = await api<Service & { repeats_changed?: number }>(old ? `/services/${old.id}` : "/services", { method: old ? "PUT" : "POST", body: { name: f.name, description: f.description, price_paise: price, is_active: f.is_active, docs: f.docs, change_repeats: f.repeats } });
      onDone(old ? `${s.name} saved.${changed ? " Bills already made keep the old fee." : ""}${s.repeats_changed ? ` ${s.repeats_changed} repeat ${s.repeats_changed === 1 ? "bill" : "bills"} changed too.` : ""}` : `${s.name} added.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={service !== null} wide title={old ? "Change a service" : "Add a service"} subtitle={old ? "Bills already made stay as they are." : "It can be put on bills at once."} onClose={onClose} onSubmit={save} submitLabel={old ? "Save" : "Add service"} busy={busy} submitDisabled={!f.name.trim() || price === null}>
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        <div className="field"><label htmlFor="s-name">Name</label><input id="s-name" autoFocus maxLength={150} placeholder="e.g. Income tax return" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="s-price">Usual fee (₹)</label><input id="s-price" inputMode="decimal" maxLength={15} placeholder="e.g. 2500" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />{old && old.was.length > 0 && <div className="hint">Before: {old.was.slice(0, 3).map((w) => `${rupees(w.price_paise)} until ${dayText(w.until_on)}`).join(", ")}</div>}</div>
      </div>
      {(changed || (old?.repeats_other_fee ?? 0) > 0) && old && <label className="check" style={{ marginTop: "0.9rem" }}><input type="checkbox" checked={f.repeats} onChange={(e) => setF({ ...f, repeats: e.target.checked })} /> Repeat bills with this service take the new fee from their next bill</label>}
      <div className="field" style={{ marginTop: "0.9rem" }}><label htmlFor="s-desc">Words printed under it on bills (optional)</label><textarea id="s-desc" rows={2} maxLength={500} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
      <h3 style={{ margin: "1.3rem 0 0.5rem" }}>Papers this work needs</h3>
      <p className="muted small" style={{ marginBottom: "0.6rem" }}>New work of this kind starts with these. Work already in hand does not change.</p>
      <div className="checks" style={{ gap: "0.55rem 0.9rem" }}>{docs.filter((d) => d.is_active || f.docs.includes(d.id)).map((d) => <label key={d.id} className="check"><input type="checkbox" checked={f.docs.includes(d.id)} onChange={(e) => setF({ ...f, docs: e.target.checked ? [...f.docs, d.id] : f.docs.filter((x) => x !== d.id) })} /> {d.name}</label>)}</div>
      <div className="row" style={{ marginTop: "0.8rem", flexWrap: "nowrap" }}><input aria-label="Another paper" placeholder="Another paper" maxLength={120} style={{ maxWidth: 280 }} value={paper} onChange={(e) => setPaper(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (paper.trim()) void addPaper(); } }} /><button type="button" disabled={!paper.trim()} onClick={() => void addPaper()}><Icon name="plus" />Add</button></div>
      {old && <label className="check" style={{ marginTop: "1.1rem" }}><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Offer it on new bills</label>}
    </Sheet>
  );
}
