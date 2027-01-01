import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { letters } from "../people";
import Icon, { type IconName } from "./Icon";

export type Tone = "ok" | "warn" | "danger" | "info" | "neutral";
const SIGN: Record<Tone, string> = { ok: "M8 12.3l2.8 2.8L16 9.6", danger: "M12 7.5v5.2M12 16.3v.1", warn: "M12 7v5.2l3.3 2", info: "M8 12h8M13 9l3 3-3 3", neutral: "M8.5 12h7" };
/** Each tone has its own shape, so the meaning is there without the colour. */
export const Sign = ({ tone }: { tone: Tone }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={`M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0Z${SIGN[tone]}`} /></svg>;

export const Avatar = ({ name, icon, small }: { name?: string; icon?: IconName; small?: boolean }) => <span className={`ava${icon ? " thing" : ""}${small ? " sm" : ""}`} aria-hidden="true">{icon ? <Icon name={icon} /> : letters(name)}</span>;

/** A card with a title and a list in it. */
export function Rows({ title, side, none, empty, foot, cw, dw, children }: { title: ReactNode; side?: ReactNode; none?: ReactNode; empty?: boolean; foot?: ReactNode; cw?: string; dw?: string; children?: ReactNode }) {
  return (
    <section className="card rows" style={{ "--cw": cw, "--dw": dw } as React.CSSProperties}>
      <div className="rows-head"><h2>{title}</h2>{side && <span>{side}</span>}</div>
      {empty ? <div className="rows-none">{none ?? "Nothing here."}</div> : <ul className="rows-list">{children}</ul>}
      {foot}
    </section>
  );
}

interface RowProps {
  /** Whose letters stand in the round mark; or an icon for a thing. */
  name?: string; icon?: IconName;
  a: ReactNode; b?: ReactNode; c?: ReactNode; tone?: Tone; d?: ReactNode;
  to?: string; onClick?: () => void; act?: ReactNode;
}
/** One line: who or what, a detail, a date or an amount, how it stands, and one thing to do. */
export function Row({ name, icon, a, b, c, tone = "neutral", d, to, onClick, act }: RowProps) {
  const inside = (
    <>
      {(name !== undefined || icon) && <Avatar name={name} icon={icon} />}
      <span className="a"><b>{a}</b>{b && <span>{b}</span>}</span>
      {c !== undefined && <span className="c">{c}</span>}
      {d !== undefined && <span className={`d tone-${tone}`}>{d && <><Sign tone={tone} /><span>{d}</span></>}</span>}
      {(to || onClick) && !act && <span className="go"><Icon name="chevronRight" /></span>}
    </>
  );
  return <li className="rw">{to ? <Link to={to}>{inside}</Link> : onClick ? <button type="button" className="rw-go" onClick={onClick}>{inside}</button> : <span className="rw-still">{inside}</span>}{act && <span className="act-wrap" style={{ display: "contents" }}>{act}</span>}</li>;
}

/** The figures that matter on a page, largest in the eye. */
export function Figures({ items }: { items: { k: string; v: ReactNode; bad?: boolean; to?: string; onClick?: () => void }[] }) {
  return (
    <section className="card">
      <ul className="figs">
        {items.map((f) => {
          const inside = <><span className="k">{f.k}</span><span className={`v${f.bad ? " tone-danger" : ""}`}>{f.v}</span></>;
          return <li key={f.k}>{f.to ? <Link to={f.to}>{inside}</Link> : f.onClick ? <button type="button" onClick={f.onClick}>{inside}</button> : inside}</li>;
        })}
      </ul>
    </section>
  );
}

export interface MoreItem { icon: IconName; text: ReactNode; to?: string; onClick?: () => void; danger?: boolean }
/** Things that are done now and then, out of the way of the daily ones. */
export function More({ items, title = "More" }: { items: (MoreItem | false | null | undefined)[]; title?: string }) {
  const list = items.filter((x): x is MoreItem => !!x);
  if (!list.length) return null;
  return (
    <section className="card">
      <h2>{title}</h2>
      <ul className="more-list">
        {list.map((m, i) => {
          const inside = <><Icon name={m.icon} /><span>{m.text}</span><span className="go"><Icon name="chevronRight" /></span></>;
          return <li key={i}>{m.to ? <Link to={m.to} className={m.danger ? "danger" : ""}>{inside}</Link> : <button type="button" className={m.danger ? "danger" : ""} onClick={m.onClick}>{inside}</button>}</li>;
        })}
      </ul>
    </section>
  );
}
export function Facts({ title, items, act }: { title: string; items: [string, ReactNode][]; act?: ReactNode }) {
  return <section className="card"><div className="side-head"><h2>{title}</h2>{act}</div><dl className="fact-list">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>;
}

/** Steps from the first to the last, filled up to where it stands now. */
export function Steps({ steps, now, tone = "info", onPick, label }: { steps: string[]; now: number; tone?: Tone; onPick?: (i: number) => void; label: string }) {
  return (
    <div className="path-steps" role="group" aria-label={label} style={{ "--tone": `var(--${tone === "neutral" ? "muted" : tone})` } as React.CSSProperties}>
      {steps.map((s, i) => {
        const cls = i < now ? "past" : i === now ? `now${i === steps.length - 1 ? " end" : ""}` : "";
        return onPick ? <button type="button" key={s} className={cls} aria-pressed={i === now} onClick={() => onPick(i)}><i />{s}</button> : <span key={s} className={cls} aria-current={i === now ? "step" : undefined}><i />{s}</span>;
      })}
    </div>
  );
}
