import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { useLoad } from "../hooks";
import { KIND_WORDS, TITLES, gstinNote, panNote, type Kind } from "../people";
import type { Client, ClientGroup } from "../types";
import Icon from "./Icon";
import Message from "./Message";
import Segmented from "./Segmented";
import Sheet from "./Sheet";

const EMPTY = { name: "", title: "", kind: "" as Kind | "", phone: "", email: "", city: "", address: "", pan: "", gstin: "", referred_by: "", file_no: "", group: "" };
type Form = typeof EMPTY;
interface Person { name: string; title: string; relation: string; phone: string; may_be_told: boolean; is_main: boolean }
const ROLES: Partial<Record<Kind, string>> = { proprietorship: "Proprietor", partnership: "Partner", llp: "Partner", company: "Director", huf: "Karta", trust: "Trustee" };
const said = /^(mr|mrs|ms|miss|dr|shri|smt|m\s*\/\s*s)\b\.?\s+/i;

/** Adds a client or changes one. `client`: an id to change, "new" to add, null when closed. */
export default function ClientForm({ client, group, onClose, onDone }: { client: number | "new" | null; group?: number | null; onClose: () => void; onDone: (c: Client, added: boolean) => void }) {
  const old = typeof client === "number";
  const [f, setF] = useState<Form>(EMPTY);
  const [people, setPeople] = useState<Person[]>([]);
  const [loaded, setLoaded] = useState<Client | null>(null);
  const [error, setError] = useState("");
  // Another client has the same PAN, GSTIN or name and mobile: saved only when that was looked at.
  const [twin, setTwin] = useState(false);
  const [sameOk, setSameOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const groups = useLoad(() => (client === null ? Promise.resolve({ items: [] }) : api<{ items: ClientGroup[] }>("/client-groups")), `groups|${client}`);
  useEffect(() => {
    if (client === null) return;
    setError(""); setTwin(false); setSameOk(false); setLoaded(null); setPeople([]);
    setF({ ...EMPTY, group: group ? String(group) : "" });
    if (client === "new") return;
    let current = true;
    api<Client>(`/clients/${client}`).then((c) => {
      if (!current) return;
      setLoaded(c);
      setF({ name: c.name, title: c.title ?? "", kind: c.kind ?? "", phone: c.phone ?? "", email: c.email ?? "", city: c.city ?? "", address: c.address ?? "", pan: c.pan ?? "", gstin: c.gstin ?? "", referred_by: c.referred_by ?? "", file_no: c.file_no ?? "", group: c.group_id ? String(c.group_id) : "" });
      setPeople((c.contacts ?? []).map((k) => ({ name: k.name, title: k.title ?? "", relation: k.relation ?? "", phone: k.phone ?? "", may_be_told: k.may_be_told, is_main: k.is_main })));
    }).catch((e: Error) => setError(e.message));
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  const set = (p: Partial<Form>) => setF({ ...f, ...p });
  const firm = f.kind !== "" && f.kind !== "person";
  const pan = panNote(f.pan, f.kind), gstin = gstinNote(f.gstin, f.pan);
  const setPerson = (i: number, p: Partial<Person>) => setPeople(people.map((x, n) => (n === i ? { ...x, ...p } : p.is_main ? { ...x, is_main: false } : x)));
  const addPerson = () => setPeople([...people, { name: "", title: "", relation: people.length || !f.kind ? "" : (ROLES[f.kind] ?? ""), phone: "", may_be_told: firm, is_main: firm && !people.length }]);
  /** "Mr." typed in front of the name goes to its own place; M/s. means a firm. */
  function takeName() {
    const m = said.exec(f.name);
    if (!m) return;
    const w = m[1].toLowerCase(), name = f.name.slice(m[0].length);
    if (w.includes("/")) set({ name, kind: firm ? f.kind : "firm", title: "" });
    else if (!firm) set({ name, kind: "person", title: { mr: "Mr.", shri: "Mr.", mrs: "Mrs.", smt: "Mrs.", ms: "Ms.", miss: "Ms.", dr: "Dr." }[w] ?? "" });
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const { group: g, ...rest } = f;
      const contacts = people.filter((p) => p.name.trim() || p.phone).map((p) => ({ ...p, title: p.title || null }));
      const body = { ...rest, title: f.title || null, kind: f.kind || null, group_id: g ? Number(g) : null, same_ok: sameOk, contacts };
      onDone(await api<Client>(old ? `/clients/${client}` : "/clients", { method: old ? "PUT" : "POST", body }), !old);
    } catch (e) { setError((e as Error).message); setTwin(e instanceof ApiError && e.status === 409); } finally { setBusy(false); }
  }
  const shortPhone = (p: string) => p !== "" && p.length !== 10;
  const field = (key: keyof Form, label: string, o: { max: number; hint?: string; upper?: boolean; digits?: boolean; type?: string; note?: { text: string; bad: boolean } | null }) => (
    <div className="field">
      <label htmlFor={`c-${key}`}>{label}</label>
      <input id={`c-${key}`} type={o.type ?? "text"} inputMode={o.digits ? "numeric" : undefined} maxLength={o.max} placeholder={o.hint} aria-invalid={o.note?.bad || undefined} value={f[key]}
        onChange={(e) => set({ [key]: o.digits ? e.target.value.replace(/\D/g, "").slice(0, o.max) : o.upper ? e.target.value.toUpperCase() : e.target.value })} />
      {o.note && <div className="hint" style={{ color: o.note.bad ? "var(--danger)" : undefined }}>{o.note.text}</div>}
    </div>
  );
  return (
    <Sheet open={client !== null} wide title={old ? "Edit client" : "Add a client"} subtitle={loaded?.folder_name ? <>Folder on the main computer: <span className="path">{loaded.folder_name}</span></> : old ? undefined : "Only the name is needed. The rest can be added later."} onClose={onClose} onSubmit={save}
      submitLabel={old ? "Save" : "Add client"} busy={busy} submitDisabled={!f.name.trim() || shortPhone(f.phone) || people.some((p) => shortPhone(p.phone)) || !!pan?.bad || !!gstin?.bad || (old && !loaded)}>
      {error && <Message kind="error">{error}</Message>}
      {twin && <label className="check" style={{ marginBottom: "0.9rem" }}><input type="checkbox" checked={sameOk} onChange={(e) => setSameOk(e.target.checked)} /> I have looked, and this is right. Save it</label>}
      <div className="row" style={{ marginBottom: "1rem" }}>
        <Segmented label="Person or firm" value={f.kind === "" ? null : firm ? "firm" : "person"} onChange={(v) => set(v === "person" ? { kind: "person" } : { kind: firm ? f.kind : "proprietorship", title: "" })} options={[{ value: "person", label: "Person" }, { value: "firm", label: "Firm or other" }]} />
        {firm && <select aria-label="Kind of firm" style={{ width: "auto" }} value={f.kind} onChange={(e) => set({ kind: e.target.value as Kind })}>{(Object.keys(KIND_WORDS) as Kind[]).filter((k) => k !== "person" && (k !== "firm" || f.kind === "firm")).map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}</select>}
        {!firm && <Segmented label="Mr., Mrs., Ms. or Dr." value={f.title || null} onChange={(v) => set({ title: v, kind: "person" })} options={TITLES.map((t) => ({ value: t as string, label: t }))} />}
      </div>
      <div className="field"><label htmlFor="c-name">Name{firm && f.kind !== "huf" && f.kind !== "trust" ? " (M/s. is put in front by itself)" : ""}</label><input id="c-name" autoFocus maxLength={150} value={f.name} onChange={(e) => set({ name: e.target.value })} onBlur={takeName} /></div>
      <div className="grid" style={{ marginTop: "0.9rem" }}>
        {field("phone", "Mobile", { max: 10, digits: true, hint: "10 digits", note: shortPhone(f.phone) ? { text: `${10 - f.phone.length} more digits`, bad: false } : null })}
        {field("email", "Email", { max: 150, type: "email" })}
        {field("file_no", "File number", { max: 50, upper: true })}
      </div>
      <div className="grid two" style={{ marginTop: "0.9rem" }}>
        {field("pan", "PAN", { max: 10, upper: true, hint: "ABCPS1234A", note: pan })}
        {field("gstin", "GSTIN", { max: 15, upper: true, hint: "Leave blank if none", note: gstin })}
      </div>
      <div className="field" style={{ marginTop: "0.9rem" }}><label htmlFor="c-address">Address</label><textarea id="c-address" className="address" rows={3} maxLength={300} placeholder={"Flat or shop number and building\nRoad and area\nCity and PIN code"} value={f.address} onChange={(e) => set({ address: e.target.value })} /><div className="hint">Printed on bills line by line, as written here.</div></div>
      <div className="grid" style={{ marginTop: "0.9rem" }}>
        {field("city", "City", { max: 100 })}
        {field("referred_by", "Referred by", { max: 150 })}
        <div className="field"><label htmlFor="c-group">Family or group</label><select id="c-group" value={f.group} onChange={(e) => set({ group: e.target.value })}><option value="">None</option>{groups.data?.items.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
      </div>
      <h3 style={{ margin: "1.4rem 0 0.2rem" }}>{firm ? "Owners and contacts" : "Who else may call"}</h3>
      <p className="muted small" style={{ marginBottom: "0.6rem" }}>{firm ? "The firm is found by their names and mobiles too. Messages go to the one you choose." : "A son, an accountant: their number is recognised when they call."}</p>
      {people.map((p, i) => (
        <div key={i} className="contact-row">
          <div className="row" style={{ flexWrap: "nowrap" }}><select aria-label="Mr. or Mrs." style={{ width: 92, flex: "none" }} value={p.title} onChange={(e) => setPerson(i, { title: e.target.value })}><option value="">–</option>{TITLES.map((t) => <option key={t}>{t}</option>)}</select><input aria-label="Name" placeholder="Name" maxLength={150} value={p.name} onChange={(e) => setPerson(i, { name: e.target.value })} /></div>
          <input aria-label="Who this is" placeholder={firm ? "Partner, accountant…" : "Son, accountant…"} maxLength={100} value={p.relation} onChange={(e) => setPerson(i, { relation: e.target.value })} />
          <input aria-label="Mobile" placeholder="Mobile" inputMode="numeric" maxLength={10} aria-invalid={shortPhone(p.phone) || undefined} value={p.phone} onChange={(e) => setPerson(i, { phone: e.target.value.replace(/\D/g, "") })} />
          <div className="row" style={{ gridColumn: "1 / 3" }}><label className="check"><input type="checkbox" checked={p.may_be_told} onChange={(e) => setPerson(i, { may_be_told: e.target.checked })} /> May be told tax and fee details</label>{firm && <label className="check"><input type="radio" name="c-main" checked={p.is_main} onChange={() => setPerson(i, { is_main: true })} /> Messages go here</label>}</div>
          <button type="button" className="link danger" onClick={() => setPeople(people.filter((_x, n) => n !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" className="small-btn" onClick={addPerson}><Icon name="plus" />{firm ? "Add an owner or contact" : "Add a person"}</button>
    </Sheet>
  );
}
