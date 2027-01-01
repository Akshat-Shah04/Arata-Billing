import type { ReactNode } from "react";

const COLOURS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
export interface Series { name: string; values: number[] }

/** Bars side by side for each month. Point at a month, or reach it with Tab, to read its figures. */
export function Bars({ title, side, names, series, text, none = "Nothing to show yet." }: { title: string; side?: ReactNode; names: string[]; series: Series[]; text: (n: number) => string; none?: string }) {
  const top = Math.max(0, ...series.flatMap((s) => s.values));
  return (
    <section className="card">
      <div className="side-head"><h2>{title}</h2>{series.length > 1 ? <span className="legend">{series.map((s, i) => <span key={s.name}><i style={{ background: COLOURS[i] }} />{s.name}</span>)}</span> : side && <span className="muted small">{side}</span>}</div>
      {!top ? <p className="muted">{none}</p> : (
        <div className="graph">
          <div className="bars">
            {names.map((n, m) => (
              <div className="slot" key={n} tabIndex={0} aria-label={`${n}: ${series.map((s) => `${s.name} ${text(s.values[m])}`).join(", ")}`}>
                {series.map((s, i) => <i key={s.name} style={{ height: `${Math.max(s.values[m] > 0 ? 1.5 : 0, (Math.max(0, s.values[m]) / top) * 100)}%`, background: COLOURS[i], animationDelay: `${m * 30}ms` }} />)}
                <div className="tip"><b>{n}</b>{series.map((s, i) => <div key={s.name}><i style={{ background: COLOURS[i] }} />{s.name} {text(s.values[m])}</div>)}</div>
              </div>
            ))}
          </div>
          <div className="names" aria-hidden="true">{names.map((n) => <span key={n}>{n}</span>)}</div>
        </div>
      )}
    </section>
  );
}

/** One bar a line, the longest first, each with its figure. */
export function Lines({ title, side, items, text, colour = 0, none = "Nothing to show yet.", most = 8, inOrder = false }: { title: string; side?: ReactNode; items: { name: string; value: number }[]; text: (n: number) => string; colour?: number; none?: string; most?: number; /** Keeps the order given, for ages and other steps. */ inOrder?: boolean }) {
  const all = inOrder ? items : items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const rest = all.slice(most);
  const shown = all.slice(0, most);
  const more = rest.reduce((t, r) => t + r.value, 0);
  const top = Math.max(1, ...shown.map((i) => i.value));
  return (
    <section className="card">
      <div className="side-head"><h2>{title}</h2>{side && <span className="muted small">{side}</span>}</div>
      {!shown.some((i) => i.value > 0) ? <p className="muted">{none}</p> : <ul className="hbars">{shown.map((i) => <li key={i.name}><span title={i.name}>{i.name}</span><b>{text(i.value)}</b><i style={{ "--w": `${(i.value / top) * 100}%`, "--c": COLOURS[colour] } as React.CSSProperties} /></li>)}{more > 0 && <li className="more"><span>{rest.length} more, together</span><b>{text(more)}</b></li>}</ul>}
    </section>
  );
}
