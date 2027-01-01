import { useState } from "react";
import { api } from "../api";
import ClientPicker, { type Picked } from "../components/ClientPicker";
import Icon from "../components/Icon";
import Message from "../components/Message";
import Pager, { usePageSize, usePaged } from "../components/Pager";
import PageHeader from "../components/PageHeader";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { formatDate, todayISO } from "../money";
import { WorkTabs } from "./Work";

interface Token { id: number; client_id: number; client_name: string; holder: string; label: string | null; expires_on: string; held_by: string | null; kept_at: string | null; notes: string | null; is_active: boolean; days_left: number; moves: { on: string; held_by: string | null; note: string | null }[] }
const EMPTY = { holder: "", label: "", expires_on: "", kept_at: "", held_by: "", notes: "" };

/** Digital signature tokens: whose, until when, and who has them now. The token's password is never asked for. */
export default function Dsc() {
  const list = useLoad(() => api<{ items: Token[]; warn_days: number }>("/dsc"), "dsc");
  const [editing, setEditing] = useState<Token | "new" | null>(null);
  const [client, setClient] = useState<Picked | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [moving, setMoving] = useState<Token | null>(null);
  const [move, setMove] = useState({ held_by: "", note: "", on: todayISO() });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const warn = list.data?.warn_days ?? 30;
  const old = editing !== "new" ? editing : null;
  function open(t: Token | "new") {
    setError("");
    setEditing(t);
    setClient(t === "new" ? null : { id: t.client_id, name: t.client_name });
    setForm(t === "new" ? EMPTY : { holder: t.holder, label: t.label ?? "", expires_on: t.expires_on, kept_at: t.kept_at ?? "", held_by: "", notes: t.notes ?? "" });
  }
  async function run(p: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    try { await p(); setNotice(message); setEditing(null); setMoving(null); list.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const save = () => {
    if (!client) return setError("Choose a client");
    if (!form.expires_on) return setError("Enter the expiry date");
    const { held_by, ...rest } = form;
    void run(() => (old ? api(`/dsc/${old.id}`, { method: "PUT", body: { ...rest, client_id: client.id, is_active: old.is_active } }) : api("/dsc", { method: "POST", body: { ...rest, held_by, client_id: client.id } })), "Saved.");
  };
  const set = (p: Partial<typeof form>) => setForm({ ...form, ...p });
  const items = list.data?.items ?? [];
  const [page, setPage] = useState(1);
  const [size, setSize] = usePageSize();
  const shown = usePaged(items, page, size);
  return (
    <>
      <PageHeader title="DSC register" subtitle={`Digital signature tokens: whose, until when, and who has them. Status warns you ${warn} days before one expires.`}>
        <button className="primary" onClick={() => open("new")}><Icon name="plus" />Add a DSC</button>
      </PageHeader>
      <WorkTabs />
      {(list.error || (error && !editing && !moving)) && <Message kind="error">{list.error || error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}
      <div className="card flush"><div className="table-wrap"><table>
        <thead><tr><th>Holder</th><th>Expires</th><th>Who has it</th><th>Last moves</th><th /></tr></thead>
        <tbody>
          {shown.map((t) => (
            <tr key={t.id} className={t.is_active ? "" : "dim"}>
              <td><strong style={{ fontWeight: 600 }}>{t.holder}</strong><div className="muted tiny">{[t.client_name !== t.holder && t.client_name, t.label].filter(Boolean).join(", ")}</div>{t.notes && <div className="muted tiny">{t.notes}</div>}</td>
              <td className="nowrap">{formatDate(t.expires_on)}<div>{!t.is_active ? <span className="badge neutral">Not in use</span> : t.days_left < 0 ? <span className="badge danger">Expired</span> : t.days_left <= warn ? <span className="badge warn">{t.days_left === 0 ? "Today" : `${t.days_left} days left`}</span> : null}</div></td>
              <td>{t.held_by ?? "In the office"}{!t.held_by && t.kept_at && <div className="muted tiny">{t.kept_at}</div>}</td>
              <td className="tiny muted">{t.moves.slice(0, 2).map((m, i) => <div key={i}>{formatDate(m.on)}: {m.held_by ? `with ${m.held_by}` : "in the office"}{m.note ? `, ${m.note}` : ""}</div>)}</td>
              <td className="right nowrap">
                {t.is_active && <button onClick={() => { setError(""); setMove({ held_by: "", note: "", on: todayISO() }); setMoving(t); }}>{t.held_by ? "Came back" : "Given out"}</button>}{" "}
                <button className="link" onClick={() => open(t)}>Edit</button>
                <button className="link" disabled={busy} onClick={() => void run(() => api(`/dsc/${t.id}`, { method: "PUT", body: { ...t, is_active: !t.is_active } }), t.is_active ? "Marked as not in use." : "Back in use.")}>{t.is_active ? "Not in use" : "Use again"}</button>
              </td>
            </tr>
          ))}
          {list.data && !items.length && <tr><td colSpan={5} className="empty-cell">No tokens in the register yet.</td></tr>}
        </tbody>
      </table></div><Pager page={page} limit={size} total={items.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} /></div>
      <Sheet open={editing !== null} title={old ? `DSC of ${old.holder}` : "Add a DSC"} subtitle="Don't write the token's password here. This register never needs it." onClose={() => setEditing(null)} onSubmit={save} submitLabel="Save" busy={busy} submitDisabled={!form.holder.trim()}>
        {error && <Message kind="error">{error}</Message>}
        <div className="field"><label htmlFor="d-client">Client</label><ClientPicker id="d-client" value={client} onChange={(c) => { setClient(c); if (c && !form.holder) set({ holder: c.name }); }} /></div>
        <div className="grid two" style={{ marginTop: "0.85rem" }}>
          <div className="field"><label htmlFor="d-holder">Name on the DSC</label><input id="d-holder" maxLength={150} value={form.holder} onChange={(e) => set({ holder: e.target.value })} /></div>
          <div className="field"><label htmlFor="d-exp">Expires on</label><input id="d-exp" type="date" value={form.expires_on} onChange={(e) => set({ expires_on: e.target.value })} /></div>
          <div className="field"><label htmlFor="d-label">Company or token number (optional)</label><input id="d-label" maxLength={100} value={form.label} onChange={(e) => set({ label: e.target.value })} /></div>
          <div className="field"><label htmlFor="d-kept">Where it is kept (optional)</label><input id="d-kept" maxLength={150} placeholder="e.g. Drawer 2" value={form.kept_at} onChange={(e) => set({ kept_at: e.target.value })} /></div>
          {!old && <div className="field"><label htmlFor="d-with">With someone else now? Who</label><input id="d-with" maxLength={150} placeholder="Blank: in the office" value={form.held_by} onChange={(e) => set({ held_by: e.target.value })} /></div>}
          <div className="field"><label htmlFor="d-notes">Notes (optional)</label><input id="d-notes" maxLength={300} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
        </div>
      </Sheet>
      <Sheet open={moving !== null} title={moving?.held_by ? "The token came back" : "Token given out"} subtitle={moving?.holder} onClose={() => setMoving(null)} busy={busy} submitLabel="Save" submitDisabled={!moving?.held_by && !move.held_by.trim()}
        onSubmit={() => void run(() => api(`/dsc/${moving!.id}/move`, { method: "POST", body: move }), "Saved.")}>
        {error && <Message kind="error">{error}</Message>}
        <div className="grid two">
          <div className="field"><label htmlFor="m-who">{moving?.held_by ? "Passed on to someone else instead? (optional)" : "Given to"}</label><input id="m-who" maxLength={150} value={move.held_by} onChange={(e) => setMove({ ...move, held_by: e.target.value })} /></div>
          <div className="field"><label htmlFor="m-on">Date</label><input id="m-on" type="date" max={todayISO()} value={move.on} onChange={(e) => setMove({ ...move, on: e.target.value })} /></div>
          <div className="field"><label htmlFor="m-note">Note (optional)</label><input id="m-note" maxLength={300} value={move.note} onChange={(e) => setMove({ ...move, note: e.target.value })} /></div>
        </div>
      </Sheet>
    </>
  );
}
