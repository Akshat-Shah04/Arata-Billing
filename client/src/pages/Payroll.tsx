import { useEffect, useState } from "react";
import { api, downloadFile, openPdf, qs } from "../api";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import Sheet from "../components/Sheet";
import { useLoad } from "../hooks";
import { formatDate, formatRupees, fyLabel, fyStartOf, paiseToInput, rupeesToPaise, todayISO } from "../money";
import BonusSheet from "../components/BonusSheet";
import Leave from "./Leave";
import Partners from "./Partners";
import { METHODS, MoneyField, plural } from "./payrollParts";

interface Line {
  id: number | null; employee_id: number; employee_name: string; designation: string | null; days_in_month: number; paid_days: number; unpaid_days: number; leave_days: number;
  basic_paise: number; hra_paise: number; other_paise: number; bonus_paise: number; cut_paise: number; gross_paise: number; pt_paise: number; tds_paise: number; recovery_paise: number;
  deduction_paise: number; net_paise: number; note: string | null; paid_on: string | null; paid_method: string | null; paid_reference: string | null;
  tds_typed?: boolean; recovery_typed?: boolean; advance_due_paise?: number; problem?: string | null;
}
interface Month {
  month: string; label: string; status: "draft" | "final"; finalised_at: string | null; finalised_by_name: string | null; lines: Line[];
  totals: Record<"gross_paise" | "pt_paise" | "tds_paise" | "recovery_paise" | "deduction_paise" | "net_paise" | "paid_paise", number>;
}
interface Advance { id: number; given_on: string; amount_paise: number; recovery_paise: number; method: string; reference: string | null; notes: string | null; due_paise: number }
interface Employee {
  id: number; born_on: string | null; name: string; employee_code: string | null; designation: string | null; mobile: string | null; email: string | null; pan: string | null; joined_on: string; left_on: string | null;
  tax_regime: "new" | "old"; bank_account_number: string | null; bank_ifsc: string | null; upi_id: string | null;
  salaries: { id: number; month: string; basic_paise: number; hra_paise: number; other_paise: number }[];
  advances: Advance[];
}

const thisMonth = () => todayISO().slice(0, 7);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shiftMonth = (m: string, by: number) => {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};

type Tab = "month" | "attendance" | "leave" | "employees" | "partners";

/** Payroll (administrator): monthly salaries, attendance, employees with their advances, and partners. */
export default function Payroll() {
  const [tab, setTab] = useState<Tab>("month");
  const [month, setMonth] = useState(thisMonth());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fy = fyStartOf(`${month}-01`)!;

  async function register() {
    setBusy(true);
    setError("");
    try {
      await downloadFile(`/payroll/register.xlsx?fy=${fy}`, `Payroll register FY ${fyLabel(fy)}.xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const say = (m: string) => {
    setError("");
    setNotice(m);
  };
  const props = { month, setMonth, say, fail: (m: string) => { setNotice(""); setError(m); } };

  return (
    <>
      <PageHeader title="Payroll" subtitle="Salaries of employees, and partners' remuneration and interest.">
        <button onClick={register} disabled={busy}>
          <Icon name="download" />
          {busy ? "Preparing…" : `Register FY ${fyLabel(fy)}`}
        </button>
      </PageHeader>
      <div className="tabs">
        <Segmented<Tab>
          label="Part of payroll"
          value={tab}
          onChange={(t) => {
            setTab(t);
            setNotice("");
            setError("");
          }}
          options={[{ value: "month", label: "Salaries" }, { value: "attendance", label: "Attendance" }, { value: "leave", label: "Leave" }, { value: "employees", label: "Employees" }, { value: "partners", label: "Partners" }]}
        />
      </div>
      {notice && <Message kind="notice">{notice}</Message>}
      {error && <Message kind="error">{error}</Message>}
      {tab === "month" && <MonthTab {...props} toEmployees={() => setTab("employees")} />}
      {tab === "attendance" && <AttendanceTab {...props} />}
      {tab === "leave" && <Leave fy={fy} say={props.say} />}
      {tab === "employees" && <EmployeesTab {...props} />}
      {tab === "partners" && <Partners say={props.say} fail={props.fail} />}
    </>
  );
}

interface TabProps { month: string; setMonth: (m: string) => void; say: (m: string) => void; fail: (m: string) => void }

function MonthPicker({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  return (
    <div className="row">
      <button className="icon-only" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
        <Icon name="chevronLeft" />
      </button>
      <strong style={{ minWidth: 130, textAlign: "center" }}>{monthLabel(month)}</strong>
      <button className="icon-only" aria-label="Next month" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))}>
        <Icon name="chevronRight" />
      </button>
    </div>
  );
}

/* ====================================================================== */

function MonthTab({ month, setMonth, say, fail, toEmployees }: TabProps & { toEmployees: () => void }) {
  const { data: p, error, reload } = useLoad(() => api<Month>(`/payroll/months/${month}`), month);
  const [editing, setEditing] = useState<Line | null>(null);
  const [paying, setPaying] = useState<Line | null>(null);
  const [bonus, setBonus] = useState(false);
  const [busy, setBusy] = useState(false);
  const final = p?.status === "final";

  async function run(fn: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await fn();
      say(message);
      reload();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const finalise = () =>
    window.confirm(`Finalise ${monthLabel(month)}?\n\nSalaries, attendance and advances of this month are then fixed, and payslips can be made. You can reopen it as long as nothing is marked as paid.`) &&
    run(() => api(`/payroll/months/${month}/finalise`, { method: "POST" }), `${monthLabel(month)} finalised. Payslips are ready.`);

  const t = p?.totals;
  const unpaid = p ? p.totals.net_paise - p.totals.paid_paise : 0;
  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      {t && p.lines.length > 0 && (
        <div className="tiles">
          <div className="tile">
            <div className="tile-label">Gross salary</div>
            <div className="tile-value">{formatRupees(t.gross_paise)}</div>
            <div className="tile-sub">{plural(p.lines.length, "employee")}</div>
          </div>
          <div className="tile">
            <div className="tile-label">Tax to deposit</div>
            <div className="tile-value">{formatRupees(t.pt_paise + t.tds_paise)}</div>
            <div className="tile-sub">
              Profession tax {formatRupees(t.pt_paise)}, TDS {formatRupees(t.tds_paise)}
            </div>
          </div>
          <div className="tile">
            <div className="tile-label">Net to pay</div>
            <div className="tile-value">{formatRupees(t.net_paise)}</div>
            <div className="tile-sub">{final ? (unpaid ? `${formatRupees(unpaid)} not yet marked as paid` : "All paid") : "Draft"}</div>
          </div>
        </div>
      )}
      <div className="card flush">
        <div className="filters">
          <MonthPicker month={month} setMonth={setMonth} />
          {p && p.lines.length > 0 && (final ? <span className="badge ok">Finalised</span> : <span className="badge warn">Draft</span>)}
          <span className="spacer" />
          {p && p.lines.length > 0 &&
            (final ? (
              <button disabled={busy || t!.paid_paise > 0} title={t!.paid_paise > 0 ? "Undo the payments first" : undefined} onClick={() => run(() => api(`/payroll/months/${month}/reopen`, { method: "POST" }), `${monthLabel(month)} reopened.`)}>
                Reopen
              </button>
            ) : (
              <>
                <button disabled={busy} onClick={() => setBonus(true)}>
                  Bonus…
                </button>
                <button className="primary" disabled={busy || p.lines.some((l) => l.problem)} onClick={finalise}>
                  Finalise {monthLabel(month)}
                </button>
              </>
            ))}
        </div>
        <div className="table-wrap">
          <table className="table-report">
            <thead>
              <tr>
                <th>Employee</th>
                <th className="num">Paid days</th>
                <th className="num">Gross</th>
                <th className="num">Prof. tax</th>
                <th className="num">TDS</th>
                <th className="num">Advance</th>
                <th className="num">Other</th>
                <th className="num">Net</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {p?.lines.map((l) => (
                <tr key={l.employee_id}>
                  <td>
                    <strong style={{ fontWeight: 600 }}>{l.employee_name}</strong>
                    <div className="muted tiny">{[l.designation, l.note].filter(Boolean).join(" · ")}</div>
                    {l.problem && <div className="tiny" style={{ color: "var(--danger)" }}>{l.problem}</div>}
                  </td>
                  <td className="num">
                    {l.paid_days} of {l.days_in_month}
                    {l.unpaid_days > 0 && <div className="tiny" style={{ color: "var(--warn)" }}>{l.unpaid_days} absent</div>}
                    {l.leave_days > 0 && <div className="muted tiny">{l.leave_days} on paid leave</div>}
                  </td>
                  <td className="num">
                    {formatRupees(l.gross_paise)}
                    {l.bonus_paise > 0 && <div className="muted tiny">bonus {formatRupees(l.bonus_paise)}</div>}
                    {l.cut_paise > 0 && <div className="muted tiny">cut {formatRupees(l.cut_paise)}</div>}
                  </td>
                  <td className="num">{formatRupees(l.pt_paise)}</td>
                  <td className="num">
                    {formatRupees(l.tds_paise)}
                    {l.tds_typed && <div className="muted tiny">typed</div>}
                  </td>
                  <td className="num">
                    {formatRupees(l.recovery_paise)}
                    {!!l.advance_due_paise && <div className="muted tiny">of {formatRupees(l.advance_due_paise)} due</div>}
                  </td>
                  <td className="num">{formatRupees(l.deduction_paise)}</td>
                  <td className="num">
                    <strong style={{ fontWeight: 600 }}>{formatRupees(l.net_paise)}</strong>
                    {l.paid_on && <div className="muted tiny">paid {formatDate(l.paid_on)}</div>}
                  </td>
                  <td className="right nowrap">
                    {!final ? (
                      <button className="link" onClick={() => setEditing(l)}>
                        Edit
                      </button>
                    ) : (
                      <>
                        {l.paid_on ? (
                          <button className="link" disabled={busy} onClick={() => window.confirm(`Undo the payment entry for ${l.employee_name}?`) && run(() => api(`/payroll/lines/${l.id}/unpay`, { method: "POST" }), "Payment entry undone.")}>
                            Undo paid
                          </button>
                        ) : (
                          <button className="link" onClick={() => setPaying(l)}>
                            Mark paid
                          </button>
                        )}
                        <button className="link" onClick={() => openPdf(`/payroll/lines/${l.id}/payslip.pdf?inline=1`).catch((e: Error) => fail(e.message))}>
                          Payslip
                        </button>
                        <button className="link" disabled={busy} onClick={() => run(() => api(`/payroll/lines/${l.id}/email`, { method: "POST" }), `Payslip emailed to ${l.employee_name}.`)}>
                          Email
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {p && !p.lines.length && (
                <tr>
                  <td colSpan={9} className="empty-cell">
                    <div className="empty">
                      <strong>No one was employed in {p.label}</strong>
                      <button className="link" onClick={toEmployees}>
                        Go to Employees to add someone
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="section-foot" style={{ marginTop: 0 }}>
        Absence does not reduce pay unless you switch that on under Employees. To cut a salary yourself, use Edit. Someone who joins or leaves during the month is paid for the days employed. PF and ESI are not worked out here; use “Other deductions” if one applies.
      </p>
      <BonusSheet open={bonus} month={month} label={monthLabel(month)} people={p?.lines.map((l) => ({ id: l.employee_id, name: l.employee_name })) ?? []} onClose={() => setBonus(false)} onDone={(m) => { setBonus(false); say(m); reload(); }} />
      <InputSheet
        line={editing}
        month={month}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          reload();
        }}
      />
      <PaidSheet
        open={paying !== null}
        title={`Salary paid to ${paying?.employee_name ?? ""}`}
        subtitle={paying ? `${formatRupees(paying.net_paise)} for ${monthLabel(month)}` : ""}
        url={`/payroll/lines/${paying?.id}/pay`}
        onClose={() => setPaying(null)}
        onSaved={() => {
          say(`${paying?.employee_name}'s salary marked as paid.`);
          setPaying(null);
          reload();
        }}
      />
    </>
  );
}

function InputSheet({ line, month, onClose, onSaved }: { line: Line | null; month: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ bonus: "", cut: "", deduction: "", tds: "", recovery: "", note: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!line) return;
    setError("");
    setF({
      bonus: line.bonus_paise ? paiseToInput(line.bonus_paise) : "", cut: line.cut_paise ? paiseToInput(line.cut_paise) : "", deduction: line.deduction_paise ? paiseToInput(line.deduction_paise) : "",
      tds: line.tds_typed ? paiseToInput(line.tds_paise) : "", recovery: line.recovery_typed ? paiseToInput(line.recovery_paise) : "", note: line.note ?? "",
    });
  }, [line]);

  const paise = (t: string) => (t.trim() === "" ? null : rupeesToPaise(t));
  const bad = [f.bonus, f.cut, f.deduction, f.tds, f.recovery].some((t) => t.trim() !== "" && rupeesToPaise(t) === null);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/payroll/months/${month}/lines/${line!.employee_id}`, {
        method: "PUT",
        body: { bonus_paise: paise(f.bonus) ?? 0, cut_paise: paise(f.cut) ?? 0, deduction_paise: paise(f.deduction) ?? 0, tds_paise: paise(f.tds), recovery_paise: paise(f.recovery), note: f.note },
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={line !== null} title={`${line?.employee_name ?? ""}, ${monthLabel(month)}`} subtitle="Leave TDS and advance empty to have them worked out." onClose={onClose} onSubmit={save} busy={busy} submitDisabled={bad}>
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        <MoneyField id="i-bonus" label="Bonus or overtime" value={f.bonus} onChange={(bonus) => setF({ ...f, bonus })} />
        <MoneyField id="i-cut" label="Salary cut" value={f.cut} onChange={(cut) => setF({ ...f, cut })} hint={line?.unpaid_days ? `Marked absent: ${line.unpaid_days} ${line.unpaid_days === 1 ? "day" : "days"}. Reduces the gross salary.` : "For absence, for example. Reduces the gross salary."} />
        <MoneyField id="i-ded" label="Other deductions" value={f.deduction} onChange={(deduction) => setF({ ...f, deduction })} />
        <MoneyField id="i-tds" label="TDS" value={f.tds} placeholder="Worked out" onChange={(tds) => setF({ ...f, tds })} />
        <MoneyField id="i-rec" label="Advance taken back" value={f.recovery} placeholder="Worked out" onChange={(recovery) => setF({ ...f, recovery })} hint={line?.advance_due_paise ? `${formatRupees(line.advance_due_paise)} is due in all.` : "No advance is due."} />
      </div>
      <div className="field" style={{ marginTop: "0.85rem" }}>
        <label htmlFor="i-note">Note (printed on the payslip)</label>
        <input id="i-note" maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
      </div>
    </Sheet>
  );
}

/** Date, method and reference of a payment already made. Used for salaries and for partners. */
export function PaidSheet({ open, title, subtitle, url, onClose, onSaved }: { open: boolean; title: string; subtitle: string; url: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ paid_on: todayISO(), method: "bank_transfer", reference: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setF({ paid_on: todayISO(), method: "bank_transfer", reference: "" });
      setError("");
    }
  }, [open]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(url, { method: "POST", body: f });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} title={title} subtitle={subtitle} onClose={onClose} onSubmit={save} submitLabel="Mark as paid" busy={busy} submitDisabled={!f.paid_on}>
      {error && <Message kind="error">{error}</Message>}
      <Message kind="info">This only records a payment you have already made. The software does not move any money.</Message>
      <div className="grid two">
        <div className="field">
          <label htmlFor="pd-on">Paid on</label>
          <input id="pd-on" type="date" max={todayISO()} value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="pd-m">How</label>
          <select id="pd-m" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
            {METHODS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pd-r">Reference (UTR or cheque no.)</label>
          <input id="pd-r" maxLength={100} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
        </div>
      </div>
    </Sheet>
  );
}

/* ====================================================================== */

type Mark = "A" | "H" | "L";
const NEXT: Record<string, Mark | null> = { "": "A", A: "H", H: "L", L: null };
const MARKS: Record<Mark, string> = { A: "Absent", H: "Half day", L: "Paid leave" };

function AttendanceTab({ month, setMonth, fail }: TabProps) {
  const { data, error, reload } = useLoad(
    () => api<{ last: string; locked: boolean; label: string; employees: { id: number; name: string; from: string; to: string; marks: Record<string, Mark> }[] }>(`/payroll/attendance${qs({ month })}`),
    month,
  );
  const [local, setLocal] = useState<Record<string, Mark | null>>({}); // shown at once, before the server answers
  useEffect(() => setLocal({}), [data]);
  const days = data ? Array.from({ length: Number(data.last.slice(8)) }, (_x, i) => `${month}-${String(i + 1).padStart(2, "0")}`) : [];
  const sunday = (d: string) => new Date(`${d}T00:00:00`).getDay() === 0;

  async function mark(id: number, day: string, now: Mark | null) {
    const status = NEXT[now ?? ""];
    setLocal((l) => ({ ...l, [`${id}|${day}`]: status }));
    try {
      await api("/payroll/attendance", { method: "PUT", body: { employee_id: id, day, status } });
    } catch (e) {
      fail((e as Error).message);
      reload();
    }
  }

  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <div className="card flush">
        <div className="filters">
          <MonthPicker month={month} setMonth={setMonth} />
          {data?.locked && <span className="badge ok">Finalised</span>}
          <span className="spacer" />
          <span className="muted small">
            <strong style={{ color: "var(--danger)" }}>A</strong> absent, <strong style={{ color: "var(--warn)" }}>H</strong> half day, <strong style={{ color: "var(--link)" }}>L</strong> paid leave
          </span>
        </div>
        <div className="table-wrap">
          <table className="attendance">
            <thead>
              <tr>
                <th>Employee</th>
                {days.map((d) => (
                  <th key={d} className={sunday(d) ? "sunday" : ""}>
                    {Number(d.slice(8))}
                  </th>
                ))}
                <th>Absent</th>
              </tr>
            </thead>
            <tbody>
              {data?.employees.map((e) => {
                const at = (d: string) => (`${e.id}|${d}` in local ? local[`${e.id}|${d}`] : (e.marks[d] ?? null));
                const unpaid = days.reduce((t, d) => t + (at(d) === "A" ? 1 : at(d) === "H" ? 0.5 : 0), 0);
                return (
                  <tr key={e.id}>
                    <td>{e.name}</td>
                    {days.map((d) => {
                      const m = at(d);
                      const employed = d >= e.from && d <= e.to;
                      return (
                        <td key={d}>
                          {employed && (
                            <button className={`mark ${m ?? ""}`} disabled={data.locked} aria-label={`${e.name}, ${formatDate(d)}: ${m ? MARKS[m] : "normal day"}`} title={m ? MARKS[m] : undefined} onClick={() => mark(e.id, d, m ?? null)}>
                              {m ?? "·"}
                            </button>
                          )}
                        </td>
                      );
                    })}
                    <td className="num-text">{unpaid || "–"}</td>
                  </tr>
                );
              })}
              {data && !data.employees.length && (
                <tr>
                  <td colSpan={33} className="empty-cell">
                    No one was employed in {data.label}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="section-foot" style={{ marginTop: 0 }}>
        Mark only the exceptions. A dot is a normal day, including Sundays and holidays. Click a day to change it.
      </p>
    </>
  );
}

/* ====================================================================== */

const EMPTY = { born_on: "", name: "", employee_code: "", designation: "", mobile: "", email: "", pan: "", joined_on: todayISO(), left_on: "", tax_regime: "new", bank_account_number: "", bank_ifsc: "", upi_id: "" };

function EmployeesTab({ month, say, fail }: TabProps) {
  const { data, error, reload } = useLoad(() => api<{ items: Employee[] }>("/payroll/employees"), "employees");
  const [editing, setEditing] = useState<Employee | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [pay, setPay] = useState({ basic: "", hra: "", other: "", month: month });
  const [raise, setRaise] = useState<Employee | null>(null);
  const [advance, setAdvance] = useState<Employee | null>(null);
  const [adv, setAdv] = useState({ given_on: todayISO(), amount: "", recovery: "", method: "cash", reference: "", notes: "" });
  const [sheetError, setSheetError] = useState("");
  const [busy, setBusy] = useState(false);

  function open(e: Employee | "new") {
    setSheetError("");
    setEditing(e);
    setPay({ basic: "", hra: "", other: "", month });
    setForm(e === "new" ? EMPTY : (Object.fromEntries(Object.keys(EMPTY).map((k) => [k, (e as any)[k] ?? ""])) as typeof EMPTY));
  }
  async function submit(fn: () => Promise<unknown>, done: string, close: () => void) {
    setBusy(true);
    setSheetError("");
    try {
      await fn();
      close();
      say(done);
      reload();
    } catch (e) {
      setSheetError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const salaryBody = { basic_paise: rupeesToPaise(pay.basic) ?? 0, hra_paise: rupeesToPaise(pay.hra || "0") ?? 0, other_paise: rupeesToPaise(pay.other || "0") ?? 0 };
  const salaryOk = !!rupeesToPaise(pay.basic) && rupeesToPaise(pay.hra || "0") !== null && rupeesToPaise(pay.other || "0") !== null;
  const save = () => {
    const body = { ...form, left_on: form.left_on || null, born_on: form.born_on || null };
    return submit(
      () => (editing === "new" ? api("/payroll/employees", { method: "POST", body: { ...body, salary: salaryBody } }) : api(`/payroll/employees/${(editing as Employee).id}`, { method: "PUT", body })),
      `${form.name.trim()} saved.`,
      () => setEditing(null),
    );
  };
  const text = (key: keyof typeof EMPTY, label: string, props: object = {}, hint = "") => (
    <div className="field">
      <label htmlFor={`e-${key}`}>{label}</label>
      <input id={`e-${key}`} maxLength={150} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
  const salaryFields = (
    <>
      <MoneyField id="s-basic" label="Basic" value={pay.basic} onChange={(basic) => setPay({ ...pay, basic })} />
      <MoneyField id="s-hra" label="HRA" value={pay.hra} onChange={(hra) => setPay({ ...pay, hra })} />
      <MoneyField id="s-other" label="Other allowances" value={pay.other} onChange={(other) => setPay({ ...pay, other })} />
    </>
  );

  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <div className="card flush">
        <div className="filters">
          <span className="muted small">{data ? plural(data.items.length, "employee") : ""}</span>
          <span className="spacer" />
          <button className="primary" onClick={() => open("new")}>
            <Icon name="plus" />
            Add employee
          </button>
        </div>
        <div className="table-wrap">
          <table className="table-report">
            <thead>
              <tr>
                <th>Name</th>
                <th>Employed</th>
                <th className="num">Monthly salary</th>
                <th>Advances due</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data?.items.map((e) => {
                const s = e.salaries.find((x) => x.month <= month) ?? e.salaries[e.salaries.length - 1];
                const due = e.advances.filter((a) => a.due_paise > 0);
                return (
                  <tr key={e.id} className={e.left_on && e.left_on < todayISO() ? "dim" : ""}>
                    <td>
                      <strong style={{ fontWeight: 600 }}>{e.name}</strong>
                      <div className="muted tiny">{[e.designation, e.mobile, e.email].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="nowrap">
                      From {formatDate(e.joined_on)}
                      {e.left_on && <div className="muted tiny">to {formatDate(e.left_on)}</div>}
                    </td>
                    <td className="num">
                      {s && formatRupees(s.basic_paise + s.hra_paise + s.other_paise)}
                      {s && <div className="muted tiny">since {monthLabel(s.month)}</div>}
                    </td>
                    <td>
                      {due.map((a) => (
                        <div key={a.id} className="small nowrap">
                          {formatRupees(a.due_paise)} <span className="muted">of {formatRupees(a.amount_paise)}, {formatDate(a.given_on)}</span>
                          {a.due_paise === a.amount_paise && (
                            <button
                              className="link danger tiny"
                              onClick={() => window.confirm(`Remove this advance of ${formatRupees(a.amount_paise)}?\n\nUse this only for a wrong entry.`) && api(`/payroll/advances/${a.id}/void`, { method: "POST" }).then(() => { say("Advance removed."); reload(); }).catch((x: Error) => fail(x.message))}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      ))}
                      {!due.length && <span className="muted">None</span>}
                    </td>
                    <td className="right nowrap">
                      <button className="link" onClick={() => open(e)}>
                        Edit
                      </button>
                      <button
                        className="link"
                        onClick={() => {
                          setSheetError("");
                          setPay({ basic: s ? paiseToInput(s.basic_paise) : "", hra: s ? paiseToInput(s.hra_paise) : "", other: s ? paiseToInput(s.other_paise) : "", month: thisMonth() });
                          setRaise(e);
                        }}
                      >
                        Change salary
                      </button>
                      <button
                        className="link"
                        onClick={() => {
                          setSheetError("");
                          setAdv({ given_on: todayISO(), amount: "", recovery: "", method: "cash", reference: "", notes: "" });
                          setAdvance(e);
                        }}
                      >
                        Give advance
                      </button>
                    </td>
                  </tr>
                );
              })}
              {data && !data.items.length && (
                <tr>
                  <td colSpan={5} className="empty-cell">
                    <div className="empty">
                      <strong>No employees yet</strong>
                      Partners are not employees. Add them under Partners.
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <PtSetting say={say} fail={fail} />

      <Sheet open={editing !== null} wide title={editing === "new" ? "Add employee" : `Edit ${form.name}`} onClose={() => setEditing(null)} onSubmit={save} submitLabel="Save" busy={busy} submitDisabled={!form.name.trim() || !form.joined_on || (editing === "new" && !salaryOk)}>
        {sheetError && <Message kind="error">{sheetError}</Message>}
        <div className="grid">
          {text("name", "Name", { autoFocus: true })}
          {text("designation", "Designation", { maxLength: 100 })}
          {text("employee_code", "Employee code", { maxLength: 30 })}
          {text("joined_on", "Joined on", { type: "date" })}
          {text("left_on", "Left on", { type: "date" }, "Fill in when they leave.")}
          {text("mobile", "Mobile", { maxLength: 10, inputMode: "numeric", placeholder: "10 digits" })}
          {text("born_on", "Date of birth", { type: "date" }, "The password of an emailed payslip, as DDMMYYYY.")}
          {text("email", "Email", { type: "email" }, "For emailing payslips.")}
          {text("pan", "PAN", { maxLength: 10, style: { textTransform: "uppercase" } })}
          <div className="field">
            <label htmlFor="e-regime">Tax regime for TDS</label>
            <select id="e-regime" value={form.tax_regime} onChange={(e) => setForm({ ...form, tax_regime: e.target.value })}>
              <option value="new">New regime (worked out)</option>
              <option value="old">Old regime (you type it)</option>
            </select>
          </div>
          {text("bank_account_number", "Bank account number", { maxLength: 30 })}
          {text("bank_ifsc", "IFSC", { maxLength: 15, style: { textTransform: "uppercase" } })}
          {text("upi_id", "UPI ID", { maxLength: 100 })}
        </div>
        {editing === "new" && (
          <>
            <h3 style={{ margin: "1.1rem 0 0.5rem" }}>Salary for a full month</h3>
            <div className="grid">{salaryFields}</div>
          </>
        )}
      </Sheet>

      <Sheet
        open={raise !== null}
        title={`Change ${raise?.name ?? ""}'s salary`}
        subtitle="Earlier months keep the salary they had."
        onClose={() => setRaise(null)}
        onSubmit={() => submit(() => api(`/payroll/employees/${raise!.id}/salary`, { method: "POST", body: { month: pay.month, ...salaryBody } }), `${raise!.name}'s salary changed from ${monthLabel(pay.month)}.`, () => setRaise(null))}
        busy={busy}
        submitDisabled={!salaryOk || !pay.month}
      >
        {sheetError && <Message kind="error">{sheetError}</Message>}
        <div className="grid two">
          <div className="field">
            <label htmlFor="s-month">From the month of</label>
            <input id="s-month" type="month" value={pay.month} onChange={(e) => setPay({ ...pay, month: e.target.value })} />
          </div>
          {salaryFields}
        </div>
      </Sheet>

      <Sheet
        open={advance !== null}
        title={`Advance to ${advance?.name ?? ""}`}
        subtitle="It is taken back from salary each month until it is cleared."
        onClose={() => setAdvance(null)}
        onSubmit={() =>
          submit(
            () => api("/payroll/advances", { method: "POST", body: { employee_id: advance!.id, given_on: adv.given_on, amount_paise: rupeesToPaise(adv.amount), recovery_paise: rupeesToPaise(adv.recovery), method: adv.method, reference: adv.reference, notes: adv.notes } }),
            `Advance recorded for ${advance!.name}.`,
            () => setAdvance(null),
          )
        }
        submitLabel="Record advance"
        busy={busy}
        submitDisabled={!rupeesToPaise(adv.amount) || !rupeesToPaise(adv.recovery) || !adv.given_on}
      >
        {sheetError && <Message kind="error">{sheetError}</Message>}
        <div className="grid two">
          <MoneyField id="v-amt" label="Amount" value={adv.amount} onChange={(amount) => setAdv({ ...adv, amount })} />
          <MoneyField id="v-rec" label="Take back each month" value={adv.recovery} onChange={(recovery) => setAdv({ ...adv, recovery })} />
          <div className="field">
            <label htmlFor="v-on">Given on</label>
            <input id="v-on" type="date" max={todayISO()} value={adv.given_on} onChange={(e) => setAdv({ ...adv, given_on: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="v-m">How</label>
            <select id="v-m" value={adv.method} onChange={(e) => setAdv({ ...adv, method: e.target.value })}>
              {METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="v-r">Reference</label>
            <input id="v-r" maxLength={100} value={adv.reference} onChange={(e) => setAdv({ ...adv, reference: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="v-n">Note</label>
            <input id="v-n" maxLength={300} value={adv.notes} onChange={(e) => setAdv({ ...adv, notes: e.target.value })} />
          </div>
        </div>
      </Sheet>
    </>
  );
}

/** Profession tax: editable, so a change of rate does not need a new version. */
function PtSetting({ say, fail }: { say: (m: string) => void; fail: (m: string) => void }) {
  const [v, setV] = useState({ above: "", amount: "", cut: false });
  useEffect(() => {
    api<{ above_paise: number; amount_paise: number; cut_absence: boolean }>("/payroll/settings").then((s) => setV({ above: paiseToInput(s.above_paise), amount: paiseToInput(s.amount_paise), cut: s.cut_absence })).catch(() => {});
  }, []);
  const [above, amount] = [rupeesToPaise(v.above), rupeesToPaise(v.amount)];
  return (
    <>
      <div className="section-label">Salary rules</div>
      <div className="card">
        <div className="grid" style={{ alignItems: "end" }}>
          <MoneyField id="pt-a" label="Profession tax when the month's gross is above" value={v.above} onChange={(x) => setV({ ...v, above: x })} />
          <MoneyField id="pt-b" label="Profession tax a month" value={v.amount} onChange={(x) => setV({ ...v, amount: x })} />
          <div>
            <button
              disabled={above === null || amount === null}
              onClick={() => api("/payroll/settings", { method: "PUT", body: { above_paise: above, amount_paise: amount, cut_absence: v.cut } }).then(() => say("Salary rules saved. They apply to months not yet finalised.")).catch((e: Error) => fail(e.message))}
            >
              Save
            </button>
          </div>
        </div>
        <label className="check" style={{ marginTop: "0.9rem" }}>
          <input type="checkbox" checked={v.cut} onChange={(e) => setV({ ...v, cut: e.target.checked })} />
          Cut the salary automatically for days marked absent
        </label>
      </div>
      <p className="section-foot">Profession tax in Gujarat: ₹200 a month above ₹12,000, since 1 April 2022. The automatic cut takes one calendar day’s pay for each absence; when it is off, absences are only recorded. Press Save after a change.</p>
    </>
  );
}
