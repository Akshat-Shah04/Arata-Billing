import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, downloadFile, qs } from "../api";
import DateRange, { presetRange, type Range } from "../components/DateRange";
import Icon from "../components/Icon";
import Message from "../components/Message";
import PageHeader from "../components/PageHeader";
import { ReportTabs } from "./MoneyReports";
import Sheet from "../components/Sheet";
import { useDebounced, useLoad } from "../hooks";
import { formatDate, formatRupees } from "../money";

interface Preview {
  ledgers: number; vouchers: number; types: { type: string; count: number; amount_paise: number }[]; warnings: string[];
  last: { from: string; to: string; at: string } | null;
}
interface Ledger { key: string; label: string; group: string; name: string }

const WHAT: Record<string, string> = {
  Sales: "Bills", Receipt: "Payments received", "Credit Note": "Credit notes", Journal: "Salaries, partners’ remuneration and discounts", Payment: "Salaries, advances and partners paid",
};

/** Export to TallyPrime (administrator): two XML files for a period, to import as masters and then transactions. */
export default function Tally() {
  const [range, setRange] = useState<Range>(presetRange("this-fy"));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const r = useDebounced(range, 250);
  const query = qs({ from: r.from, to: r.to });
  const preview = useLoad(() => api<Preview>(`/tally/preview${query}`), query);
  const d = preview.data;

  async function download(kind: "masters" | "vouchers") {
    setBusy(kind);
    setError("");
    try {
      await downloadFile(`/tally/${kind}.xml${query}`, kind === "masters" ? "Tally 1 - Masters.xml" : `Tally 2 - Vouchers ${r.from} to ${r.to}.xml`);
      if (kind === "vouchers") preview.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader title="Export to Tally" subtitle="Bills, receipts and payroll as XML files that TallyPrime imports directly.">
        <Link to="/reports" className="btn">
          <Icon name="chevronLeft" />
          Reports
        </Link>
        <button onClick={() => setOpen(true)}>
          <Icon name="settings" />
          Ledger names
        </button>
      </PageHeader>
      <ReportTabs />
      {(error || preview.error) && <Message kind="error">{error || preview.error}</Message>}
      {notice && <Message kind="notice">{notice}</Message>}

      <div className="card">
        <DateRange value={range} onChange={setRange} idPrefix="tally" />
        {d?.last && (
          <p className="muted small" style={{ margin: "0.75rem 0 0" }}>
            Last exported: {formatDate(d.last.from)} to {formatDate(d.last.to)}, on {new Date(d.last.at).toLocaleDateString("en-IN", { dateStyle: "medium" })}.
          </p>
        )}
      </div>

      {d?.warnings.map((w) => (
        <Message key={w} kind="warn">
          {w}
        </Message>
      ))}

      <div className="card flush">
        <div className="table-wrap">
          <table className="table-report">
            <thead>
              <tr>
                <th>Voucher type in Tally</th>
                <th>What it holds</th>
                <th className="num">Vouchers</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {d?.types.map((t) => (
                <tr key={t.type}>
                  <td>
                    <strong style={{ fontWeight: 600 }}>{t.type}</strong>
                  </td>
                  <td>{WHAT[t.type]}</td>
                  <td className="num">{t.count}</td>
                  <td className="num">{formatRupees(t.amount_paise)}</td>
                </tr>
              ))}
              {d && !d.vouchers && (
                <tr>
                  <td colSpan={4} className="empty-cell">
                    Nothing to export in these dates.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="filters">
          <button className="primary" disabled={!d?.vouchers || busy !== ""} onClick={() => download("masters")}>
            <Icon name="download" />
            {busy === "masters" ? "Preparing…" : `1. Masters (${d?.ledgers ?? 0} ledgers)`}
          </button>
          <button className="primary" disabled={!d?.vouchers || busy !== ""} onClick={() => download("vouchers")}>
            <Icon name="download" />
            {busy === "vouchers" ? "Preparing…" : `2. Vouchers (${d?.vouchers ?? 0})`}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>In TallyPrime</h2>
        <ol style={{ margin: 0, paddingLeft: "1.2rem", lineHeight: 1.7 }}>
          <li>Take a backup of the company and open it.</li>
          <li>
            Press <strong>Alt+O</strong> (Import), choose <strong>Masters</strong> and the first file. For masters that already exist, choose <strong>Ignore Duplicates</strong>, so your own ledgers are not changed.
          </li>
          <li>
            Press <strong>Alt+O</strong> again, choose <strong>Transactions</strong> and the second file.
          </li>
          <li>Compare the number of vouchers and the totals with the table above.</li>
        </ol>
        <p className="muted small" style={{ margin: "0.75rem 0 0" }}>
          To keep the bill and receipt numbers, set voucher numbering to Manual for Sales, Receipt and Credit Note in Tally. The number is also saved as the reference. If you import the same dates again, switch on “Overwrite voucher
          when a voucher with same GUID exists” in Tally’s import settings.
        </p>
      </div>
      <LedgerSheet
        open={open}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          setNotice("Ledger names saved.");
          preview.reload();
        }}
      />
    </>
  );
}

function LedgerSheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [items, setItems] = useState<Ledger[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setError("");
    api<{ items: Ledger[] }>("/tally/ledgers").then((r) => setItems(r.items)).catch((e: Error) => setError(e.message));
  }, [open]);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("/tally/ledgers", { method: "PUT", body: Object.fromEntries(items.map((i) => [i.key, i.name])) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open={open}
      wide
      title="Ledger names in Tally"
      subtitle="Type each name exactly as it is in your Tally company. A ledger that is not there yet is created in the group shown."
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      submitDisabled={!items.length || items.some((i) => !i.name.trim())}
    >
      {error && <Message kind="error">{error}</Message>}
      <div className="grid two">
        {items.map((i) => (
          <div className="field" key={i.key}>
            <label htmlFor={`t-${i.key}`}>{i.label}</label>
            <input id={`t-${i.key}`} maxLength={100} value={i.name} onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, name: e.target.value } : x)))} />
            <div className="hint">{i.group}</div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
