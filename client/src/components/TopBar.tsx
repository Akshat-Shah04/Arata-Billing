import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, qs } from "../api";
import { useDebounced } from "../hooks";
import { rupees } from "../money";
import { formal, named, phoneText } from "../people";
import { nameOf, useBack } from "../trail";
import type { BillSummary, Client, Page } from "../types";
import { STATUS_WORDS, workName, type Task } from "../work";
import Icon from "./Icon";
import { Avatar } from "./Rows";
import ThemeToggle from "./ThemeToggle";

interface Hit { to: string; name?: string; icon?: "work" | "bills"; a: string; b: string }
/** The same search on every page: a client, a piece of work or a bill. */
function TopSearch() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [hits, setHits] = useState<{ title: string; items: Hit[] }[] | null>(null);
  const [on, setOn] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const q = useDebounced(text.trim(), 220);
  useEffect(() => {
    if (!q) { setHits(null); return; }
    let current = true;
    void Promise.all([api<Page<Client>>(`/clients${qs({ q, limit: 5 })}`), api<{ items: Task[] }>(`/work${qs({ q, show: "open" })}`), api<Page<BillSummary>>(`/bills${qs({ q, limit: 4 })}`)]).then(([c, w, b]) => {
      if (!current) return;
      setOn(0);
      setHits([
        { title: "Clients", items: c.items.map((x) => ({ to: `/clients/${x.id}`, name: x.name, a: formal(x), b: [phoneText(x.phone), x.group_name, x.city].filter(Boolean).join(", ") })) },
        { title: "Work", items: w.items.slice(0, 4).map((x) => ({ to: `/work/${x.id}`, icon: "work" as const, a: workName(x), b: `${named(x)}, ${STATUS_WORDS[x.status].toLowerCase()}` })) },
        { title: "Bills", items: b.items.map((x) => ({ to: `/bills/${x.id}`, icon: "bills" as const, a: `Bill ${x.bill_no}`, b: `${named(x)}, ${rupees(x.total_paise)}` })) },
      ].filter((g) => g.items.length));
    }).catch(() => current && setHits(null));
    return () => { current = false; };
  }, [q]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setHits(null); };
    // Ctrl+K from anywhere, as in other programs.
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); box.current?.querySelector("input")?.focus(); } };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", key); };
  }, []);
  const flat = hits?.flatMap((g) => g.items) ?? [];
  const open = (h: Hit) => { setText(""); setHits(null); navigate(h.to); };
  let n = -1;
  return (
    <div className="top-search" ref={box} role="search">
      <Icon name="search" />
      <input type="search" aria-label="Find a client, work or a bill" placeholder="Client, work or bill" value={text} maxLength={100} autoComplete="off"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setHits(null); setText(""); } else if (e.key === "ArrowDown") { e.preventDefault(); setOn((i) => Math.min(flat.length - 1, i + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setOn((i) => Math.max(0, i - 1)); } else if (e.key === "Enter" && flat[on]) open(flat[on]);
        }} />
      {hits && (
        <div className="found">
          {!hits.length && <div className="rows-none">Nothing found for “{q}”.</div>}
          {hits.map((g) => <div key={g.title}><h3>{g.title}</h3>{g.items.map((h) => { n++; const i = n; return <Link key={`${h.to}${h.a}`} to={h.to} className={i === on ? "on" : ""} onPointerMove={() => setOn(i)} onClick={(e) => { e.preventDefault(); open(h); }}><Avatar name={h.name} icon={h.icon} small /><span><b>{h.a}</b><small>{h.b}</small></span></Link>; })}</div>)}
        </div>
      )}
    </div>
  );
}

export default function TopBar() {
  const back = useBack();
  return (
    <div className="topbar no-print">
      <div className="crumbs">
        <button type="button" className="back-btn" disabled={!back.to} onClick={back.go} aria-label={back.to ? `Back to ${back.to}` : "Nothing to go back to"} data-tip={back.to ? `Back to ${back.to}` : undefined}><Icon name="chevronLeft" /></button>
        {back.up && back.here !== nameOf(back.up) && <><Link className="parent" to={back.up}>{nameOf(back.up)}</Link><span className="slash">/</span></>}
        <span className="here">{back.here}</span>
      </div>
      <span className="spacer" />
      <ThemeToggle />
      <TopSearch />
    </div>
  );
}
