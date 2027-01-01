import { useEffect, useState } from "react";
import { api, qs } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import Sheet from "../components/Sheet";
import { useDebounced, useLoad } from "../hooks";
import { formatDate, formatRupees, fyLabel, fyStartOf, rupeesToPaise, todayISO } from "../money";
import { panNote } from "../people";
import { PaidSheet } from "./Payroll";
import { MoneyField } from "./payrollParts";

interface Partner { id: number; name: string; pan: string; email: string | null; is_working: boolean; is_active: boolean; credited_paise: number; interest_paise: number; tds_paise: number }
interface Entry {
  id: number; partner_id: number; partner_name: string; entry_date: string; kind: string; amount_paise: number; tds_paise: number; narration: string | null;
  paid_on: string | null; paid_reference: string | null; voided_at: string | null; void_reason: string | null;
}
interface Data { fy: number; label: string; partners: Partner[]; entries: Entry[]; totals: { credited_paise: number; interest_paise: number; tds_paise: number } }

const KINDS: [string, string][] = [["remuneration", "Remuneration"], ["bonus", "Bonus"], ["commission", "Commission"], ["interest", "Interest on capital or loan"]];
const THIS_FY = fyStartOf(todayISO())!;
const FIRST_FY = 2025; // TDS on partners began on 1 April 2025

/** Partners' remuneration and interest, the TDS on them, and the limit on what the firm can deduct. */
export default function Partners({ say, fail }: { say: (m: string) => void; fail: (m: string) => void }) {
  const [fy, setFy] = useState(THIS_FY);
  const { data: d, error, reload } = useLoad(() => api<Data>(`/payroll/partners?fy=${fy}`), String(fy));
  const [partner, setPartner] = useState<Partner | "new" | null>(null);
  const [pf, setPf] = useState({ name: "", pan: "", email: "", is_working: true, is_active: true });
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Entry | null>(null);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [reason, setReason] = useState("");
  const [sheetError, setSheetError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(fn: () => Promise<unknown>, message: string, close: () => void) {
    setBusy(true);
    setSheetError("");
    try {
      await fn();
      close();
      say(message);
      reload();
    } catch (e) {
      setSheetError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const openPartner = (p: Partner | "new") => {
    setSheetError("");
    setPf(p === "new" ? { name: "", pan: "", email: "", is_working: true, is_active: true } : { name: p.name, pan: p.pan, email: p.email ?? "", is_working: p.is_working, is_active: p.is_active });
    setPartner(p);
  };
  const pan = panNote(pf.pan, "");
  const active = d?.partners.filter((p) => p.is_active) ?? [];

  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <div className="card flush">
        <div className="filters">
          <select aria-label="Financial year" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
            {Array.from({ length: THIS_FY - FIRST_FY + 1 }, (_x, i) => THIS_FY - i).map((y) => (
              <option key={y} value={y}>
                FY {fyLabel(y)}
              </option>
            ))}
          </select>
          <span className="spacer" />
          <button onClick={() => openPartner("new")}>
            <Icon name="plus" />
            Add partner
          </button>
          <button className="primary" disabled={!active.length} onClick={() => setAdding(true)}>
            <Icon name="plus" />
            Credit an amount
          </button>
        </div>
        <div className="table-wrap">
          <table className="table-report">
            <thead>
              <tr>
                <th>Partner</th>
                <th className="num">Remuneration, bonus, commission</th>
                <th className="num">Interest</th>
                <th className="num">TDS</th>
                <th className="num">Net</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d?.partners.map((p) => (
                <tr key={p.id} className={p.is_active ? "" : "dim"}>
                  <td>
                    <strong style={{ fontWeight: 600 }}>{p.name}</strong>
                    <div className="muted tiny">
                      {p.pan}, {p.is_active ? (p.is_working ? "working partner" : "not a working partner") : "no longer a partner"}
                    </div>
                  </td>
                  <td className="num">{formatRupees(p.credited_paise - p.interest_paise)}</td>
                  <td className="num">{formatRupees(p.interest_paise)}</td>
                  <td className="num">{formatRupees(p.tds_paise)}</td>
                  <td className="num">{formatRupees(p.credited_paise - p.tds_paise)}</td>
                  <td className="right">
                    <button className="link" onClick={() => openPartner(p)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
              {d && d.partners.length > 1 && (
                <tr>
                  <td><strong>Total</strong></td>
                  <td className="num"><strong>{formatRupees(d.totals.credited_paise - d.totals.interest_paise)}</strong></td>
                  <td className="num"><strong>{formatRupees(d.totals.interest_paise)}</strong></td>
                  <td className="num"><strong>{formatRupees(d.totals.tds_paise)}</strong></td>
                  <td className="num"><strong>{formatRupees(d.totals.credited_paise - d.totals.tds_paise)}</strong></td>
                  <td />
                </tr>
              )}
              {d && !d.partners.length && (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    Add the partners first.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {d && d.entries.length > 0 && (
        <div className="card flush">
          <div className="card-pad">
            <h2 style={{ margin: 0 }}>Entries in FY {d.label}</h2>
          </div>
          <div className="table-wrap">
            <table className="table-report">
              <thead>
                <tr>
                  <th>Credited on</th>
                  <th>Partner</th>
                  <th>For</th>
                  <th className="num">Amount</th>
                  <th className="num">TDS</th>
                  <th className="num">Net</th>
                  <th>Paid</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.entries.map((e) => (
                  <tr key={e.id} className={e.voided_at ? "dim" : ""}>
                    <td className="nowrap">{formatDate(e.entry_date)}</td>
                    <td>{e.partner_name}</td>
                    <td style={{ textTransform: "capitalize" }}>
                      {e.kind}
                      {e.narration && <div className="muted tiny" style={{ textTransform: "none" }}>{e.narration}</div>}
                      {e.voided_at && <div className="tiny" style={{ textTransform: "none" }}>Removed: {e.void_reason}</div>}
                    </td>
                    <td className="num">{formatRupees(e.amount_paise)}</td>
                    <td className="num">{formatRupees(e.tds_paise)}</td>
                    <td className="num">{formatRupees(e.amount_paise - e.tds_paise)}</td>
                    <td className="nowrap">{e.paid_on ? formatDate(e.paid_on) : "–"}</td>
                    <td className="right nowrap">
                      {!e.voided_at && (
                        <>
                          {!e.paid_on && (
                            <button className="link" onClick={() => setPaying(e)}>
                              Mark paid
                            </button>
                          )}
                          <button
                            className="link danger"
                            onClick={() => {
                              setReason("");
                              setSheetError("");
                              setRemoving(e);
                            }}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Limit fy={fy} tick={d?.totals.credited_paise ?? 0} />

      <Sheet
        open={partner !== null}
        title={partner === "new" ? "Add partner" : `Edit ${pf.name}`}
        onClose={() => setPartner(null)}
        onSubmit={() => submit(() => (partner === "new" ? api("/payroll/partners", { method: "POST", body: pf }) : api(`/payroll/partners/${(partner as Partner).id}`, { method: "PUT", body: pf })), `${pf.name.trim()} saved.`, () => setPartner(null))}
        busy={busy}
        submitDisabled={!pf.name.trim() || pf.pan.length !== 10 || !!pan?.bad}
      >
        {sheetError && <Message kind="error">{sheetError}</Message>}
        <div className="grid two">
          <div className="field">
            <label htmlFor="q-name">Name, as on the PAN</label>
            <input id="q-name" autoFocus maxLength={150} value={pf.name} onChange={(e) => setPf({ ...pf, name: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="q-pan">PAN</label>
            <input id="q-pan" maxLength={10} style={{ textTransform: "uppercase" }} value={pf.pan} aria-invalid={pan?.bad || undefined} onChange={(e) => setPf({ ...pf, pan: e.target.value.toUpperCase() })} />
            {pan && <div className="hint" style={{ color: pan.bad ? "var(--danger)" : undefined }}>{pan.text}</div>}
          </div>
          <div className="field">
            <label htmlFor="q-email">Email (optional)</label>
            <input id="q-email" type="email" maxLength={150} value={pf.email} onChange={(e) => setPf({ ...pf, email: e.target.value })} />
          </div>
        </div>
        <label className="check" style={{ marginTop: "0.9rem" }}>
          <input type="checkbox" checked={pf.is_working} onChange={(e) => setPf({ ...pf, is_working: e.target.checked })} />
          Working partner
        </label>
        {partner !== "new" && (
          <label className="check" style={{ marginTop: "0.5rem" }}>
            <input type="checkbox" checked={pf.is_active} onChange={(e) => setPf({ ...pf, is_active: e.target.checked })} />
            Still a partner
          </label>
        )}
      </Sheet>

      <EntrySheet
        open={adding}
        partners={active}
        onClose={() => setAdding(false)}
        onSaved={(m) => {
          setAdding(false);
          say(m);
          reload();
        }}
      />
      <PaidSheet
        open={paying !== null}
        title={`Paid to ${paying?.partner_name ?? ""}`}
        subtitle={paying ? `${formatRupees(paying.amount_paise - paying.tds_paise)} after TDS` : ""}
        url={`/payroll/partner-entries/${paying?.id}/pay`}
        onClose={() => setPaying(null)}
        onSaved={() => {
          setPaying(null);
          say("Payment recorded.");
          reload();
        }}
      />
      <Sheet
        open={removing !== null}
        title="Remove this entry?"
        subtitle={removing ? `${removing.partner_name}, ${formatRupees(removing.amount_paise)} on ${formatDate(removing.entry_date)}. It stays in the list, marked as removed.` : ""}
        onClose={() => setRemoving(null)}
        onSubmit={() => submit(() => api(`/payroll/partner-entries/${removing!.id}/void`, { method: "POST", body: { reason } }), "Entry removed.", () => setRemoving(null))}
        submitLabel="Remove"
        tone="danger"
        busy={busy}
        submitDisabled={!reason.trim()}
      >
        {sheetError && <Message kind="error">{sheetError}</Message>}
        <div className="field">
          <label htmlFor="x-reason">Reason</label>
          <input id="x-reason" autoFocus maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </Sheet>
    </>
  );
}

function EntrySheet({ open, partners, onClose, onSaved }: { open: boolean; partners: Partner[]; onClose: () => void; onSaved: (m: string) => void }) {
  const [f, setF] = useState({ partner: "", date: todayISO(), kind: "remuneration", amount: "", narration: "", expect: true });
  const [w, setW] = useState<{ tds_paise: number; credited_before_paise: number; tds_short_paise: number; not_working: boolean } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setF({ partner: partners.length === 1 ? String(partners[0].id) : "", date: todayISO(), kind: "remuneration", amount: "", narration: "", expect: true });
    setError("");
    setW(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const amount = rupeesToPaise(f.amount);
  const body = { partner_id: Number(f.partner), entry_date: f.date, kind: f.kind, amount_paise: amount, narration: f.narration, expect_over_limit: f.expect };
  const key = useDebounced(open && f.partner && f.date && amount ? JSON.stringify(body) : "", 250);
  useEffect(() => {
    if (!key) {
      setW(null);
      return;
    }
    let current = true;
    api<typeof w>("/payroll/partner-entries/preview", { method: "POST", body: JSON.parse(key) })
      .then((r) => {
        if (!current) return;
        setW(r);
        setError("");
      })
      .catch((e: Error) => {
        if (!current) return;
        setW(null);
        setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [key]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("/payroll/partner-entries", { method: "POST", body });
      onSaved("Amount credited.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} title="Credit an amount to a partner" subtitle="Remuneration, bonus, commission or interest. Share of profit and drawings do not go here." onClose={onClose} onSubmit={save} submitLabel="Credit" busy={busy} submitDisabled={!w || !amount}>
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        <div className="field">
          <label htmlFor="n-p">Partner</label>
          <select id="n-p" value={f.partner} onChange={(e) => setF({ ...f, partner: e.target.value })}>
            <option value="">Choose…</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="n-k">For</label>
          <select id="n-k" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {KINDS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="n-d">Date</label>
          <input id="n-d" type="date" max={todayISO()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          <div className="hint">Credit to the account or payment, whichever is earlier.</div>
        </div>
        <MoneyField id="n-a" label="Amount before TDS" value={f.amount} onChange={(a) => setF({ ...f, amount: a })} />
      </div>
      <div className="field" style={{ marginTop: "0.85rem" }}>
        <label htmlFor="n-n">Narration</label>
        <input id="n-n" maxLength={200} value={f.narration} onChange={(e) => setF({ ...f, narration: e.target.value })} />
      </div>
      <label className="check" style={{ margin: "0.9rem 0" }}>
        <input type="checkbox" checked={f.expect} onChange={(e) => setF({ ...f, expect: e.target.checked })} />
        This partner’s total is likely to cross ₹20,000 this year
      </label>
      {w && amount && (
        <dl className="facts">
          <dt>Credited earlier this year</dt>
          <dd>{formatRupees(w.credited_before_paise)}</dd>
          <dt>TDS on this entry</dt>
          <dd>{formatRupees(w.tds_paise)}</dd>
          <hr />
          <dt className="total">Net to the partner</dt>
          <dd className="total">{formatRupees(amount - w.tds_paise)}</dd>
        </dl>
      )}
      {!!w?.tds_short_paise && <Message kind="warn">This entry is too small to cover the TDS due on earlier ones. {formatRupees(w.tds_short_paise)} is still to be deducted.</Message>}
      {w?.not_working && <Message kind="warn">This is not a working partner, so the firm can’t deduct this amount as an expense.</Message>}
    </Sheet>
  );
}

/** Section 35(e) of the Income-tax Act 2025 (earlier 40(b)): what can be deducted, against what has been credited. */
function Limit({ fy, tick }: { fy: number; tick: number }) {
  const [text, setText] = useState("");
  const minus = text.trim().startsWith("-");
  const p = rupeesToPaise(text.trim().replace(/^-\s*/, ""));
  const book = p === null ? null : minus ? -p : p;
  const key = useDebounced(book === null ? "" : `${qs({ fy, book_profit_paise: book })}|${tick}`, 250);
  const { data } = useLoad(() => (key ? api<{ limit_paise: number; credited_paise: number; over_paise: number } | null>(`/payroll/partner-limit${key.split("|")[0]}`) : Promise.resolve(null)), key);
  return (
    <>
      <div className="section-label">Limit on remuneration for FY {fyLabel(fy)}</div>
      <div className="card">
        <div className="grid" style={{ alignItems: "start" }}>
          <MoneyField id="l-b" label="Book profit before partners’ remuneration" allowMinus value={text} onChange={setText} hint="Start with a minus sign for a loss." />
          <div>
            {data && (
              <dl className="facts">
                <dt>Most that can be deducted</dt>
                <dd>{formatRupees(data.limit_paise)}</dd>
                <dt>Credited to working partners</dt>
                <dd>{formatRupees(data.credited_paise)}</dd>
                <hr />
                <dt className="total">{data.over_paise ? "Over the limit" : "Room left"}</dt>
                <dd className="total" style={data.over_paise ? { color: "var(--danger)" } : undefined}>
                  {formatRupees(data.over_paise || data.limit_paise - data.credited_paise)}
                </dd>
              </dl>
            )}
          </div>
        </div>
      </div>
      <p className="section-foot">
        {fy >= 2026 ? "Section 35(e), Income-tax Act 2025" : "Section 40(b)"}: on the first ₹6,00,000 of book profit, or a loss, ₹3,00,000 or 90%, whichever is more; 60% on the rest. The LLP agreement must also authorise the remuneration. Interest has its own
        limit of 12% a year and is not counted here.
      </p>
    </>
  );
}
