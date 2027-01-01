import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, downloadFile, qs } from "../api";
import { useAuth } from "../auth";
import ClientForm from "../components/ClientForm";
import GroupsSheet from "../components/GroupsSheet";
import Icon from "../components/Icon";
import ImportSheet from "../components/ImportSheet";
import LedgerSheet, { type LedgerTarget } from "../components/LedgerSheet";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Pager, { usePageSize } from "../components/Pager";
import { Figures, More, Row, Rows } from "../components/Rows";
import Segmented from "../components/Segmented";
import TitlesSheet from "../components/TitlesSheet";
import { useDebounced, useLoad } from "../hooks";
import { formal, isFirm, phoneText } from "../people";
import { useKept } from "../trail";
import type { Client, ClientGroup, Page } from "../types";

type View = "all" | "family" | "missing" | "removed";
/** What is still to be asked for, the most useful first. */
const lacks = (c: Client) => (!c.phone ? "Mobile missing" : c.no_pan ? "PAN missing" : isFirm(c) && !c.main_contact ? "No owner yet" : !c.formal_title && c.kind !== "huf" && c.kind !== "trust" ? "Mr. or Mrs.?" : "");

export default function Clients() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useKept("search", "");
  const [view, setView] = useKept<View>("view", "all");
  const [group, setGroup] = useKept("group", "");
  const [page, setPage] = useKept("page", 1);
  const [size, setSize] = usePageSize();
  const q = useDebounced(search);
  const { data, error, loading, reload } = useLoad(
    () => api<Page<Client> & { missing: number }>(`/clients${qs({ q, page, limit: size, group_id: view === "family" ? group : "", missing: view === "missing" || undefined, only_deleted: view === "removed" || undefined })}`),
    `${q}|${page}|${size}|${view}|${group}`,
  );
  const totals = useLoad(() => api<Page<Client> & { missing: number }>(`/clients${qs({ limit: 1 })}`), "totals");
  const groups = useLoad(() => api<{ items: ClientGroup[] }>("/client-groups"), "groups");
  const [form, setForm] = useState<"new" | null>(null);
  const [managing, setManaging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [titles, setTitles] = useState(false);
  const [ledger, setLedger] = useState<LedgerTarget | null>(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const again = () => { reload(); totals.reload(); groups.reload(); };
  useEffect(() => { if (params.get("import")) { setImporting(true); setParams({}, { replace: true }); } }, [params, setParams]);
  const show = (v: View) => { setView(v); setPage(1); };
  const families = view === "family" && !group;
  const chosen = groups.data?.items.find((g) => String(g.id) === group);
  const found = groups.data?.items.filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase())) ?? [];
  const total = totals.data?.total ?? 0, missing = totals.data?.missing ?? 0;
  return (
    <>
      <PageHeader title="Clients" subtitle={totals.data ? `${total} ${total === 1 ? "client" : "clients"}. Every client is kept once.` : " "}>
        <button onClick={() => setImporting(true)}>Upload a client file</button>
        <button className="primary" onClick={() => setForm("new")}>Add a client</button>
      </PageHeader>
      {notice && <Message kind="notice">{notice}</Message>}
      {(error || problem) && <Message kind="error">{error || problem}</Message>}
      <div style={{ marginBottom: "1.1rem" }}><Segmented label="Which clients" value={view} onChange={show} options={[{ value: "all", label: "All" }, { value: "family", label: "Families" }, { value: "missing", label: `Something missing${missing ? ` (${missing})` : ""}` }, ...(view === "removed" ? [{ value: "removed" as const, label: "Removed" }] : [])]} /></div>
      <div className="cols">
        <div>
          <div className="search big"><Icon name="search" /><input type="search" aria-label="Search clients" placeholder="Name, owner, mobile or file number" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /></div>
          {families ? (
            <Rows title="Families and groups" side={`${found.length}`} empty={!found.length} none="No family yet. Make one to see everyone together and send one statement." cw="120px" dw="0px">
              {found.map((g) => <Row key={g.id} name={g.name} a={g.name} c={`${g.member_count} ${g.member_count === 1 ? "client" : "clients"}`} onClick={() => { setGroup(String(g.id)); setPage(1); setSearch(""); }} />)}
            </Rows>
          ) : (
            <Rows title={chosen && view === "family" ? <>{chosen.name} <button type="button" className="link" onClick={() => setGroup("")}>All families</button></> : view === "removed" ? "Removed clients" : "Clients"} side={view === "family" && chosen ? <button type="button" className="link" onClick={() => setLedger({ kind: "group", id: chosen.id, name: chosen.name })}>One statement for all</button> : "By name"} cw="124px" dw="160px"
              empty={!!data && !data.items.length && !loading} none={q ? "No client matches these words." : view === "missing" ? "Nothing is missing. Every client has a mobile, a PAN and a proper name." : view === "removed" ? "No client was removed." : "No clients yet. Add one, or upload the file you already have."}
              foot={data && <Pager page={data.page} limit={size} total={data.total} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} />}>
              {data?.items.map((c) => {
                const lack = lacks(c);
                return <Row key={c.id} name={c.name} a={formal(c)} b={c.main_contact && isFirm(c) ? c.main_contact : [c.group_name, c.city, c.file_no && `file ${c.file_no}`].filter(Boolean).join(", ")} c={phoneText(c.phone)} tone={c.is_deleted ? "neutral" : lack ? "warn" : "ok"} d={c.is_deleted ? "Removed" : lack || "Complete"} to={`/clients/${c.id}`}
                  act={c.is_deleted ? <button type="button" className="act" onClick={() => api(`/clients/${c.id}/restore`, { method: "POST" }).then(() => { setNotice(`${c.name} is back.`); again(); }).catch((e: Error) => setProblem(e.message))}>Bring back</button> : undefined} />;
              })}
            </Rows>
          )}
        </div>
        <div className="side">
          <Figures items={[{ k: "Clients", v: total, onClick: () => show("all") }, { k: "Something missing", v: missing, bad: missing > 0, onClick: () => show("missing") }]} />
          <More items={[
            { icon: "clients", text: "Families and groups", onClick: () => setManaging(true) },
            { icon: "payroll", text: "Add Mr., Mrs. or Ms.", onClick: () => setTitles(true) },
            { icon: "undo", text: "Removed clients", onClick: () => show("removed") },
            user?.role === "admin" && { icon: "save", text: "All clients in Excel", onClick: () => void downloadFile("/clients/export.xlsx", "Clients.xlsx").catch((e: Error) => setProblem(e.message)) },
          ]} />
        </div>
      </div>
      <ClientForm client={form} group={view === "family" && group ? Number(group) : null} onClose={() => setForm(null)} onDone={(c) => { setForm(null); navigate(`/clients/${c.id}`); }} />
      <ImportSheet open={importing} onClose={() => setImporting(false)} onDone={(m) => { setImporting(false); setNotice(m); again(); }} />
      <TitlesSheet open={titles} onClose={() => setTitles(false)} onDone={(m) => { setTitles(false); setNotice(m); again(); }} />
      <LedgerSheet target={ledger} onClose={() => setLedger(null)} />
      <GroupsSheet open={managing} groups={groups.data?.items ?? []} onClose={() => setManaging(false)} onChanged={again} onShow={(g) => { setManaging(false); setView("family"); setGroup(String(g.id)); setPage(1); }} onLedger={(g) => { setManaging(false); setLedger({ kind: "group", id: g.id, name: g.name }); }} />
    </>
  );
}
