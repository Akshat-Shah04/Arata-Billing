import { useEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import Icon from "./Icon";

export const SIZES = [10, 25, 50];
const KEY = "billing_page_size";
/** How many lines a list shows at a time. One choice for every list, kept on this computer. */
export function usePageSize(): [number, (n: number) => void] {
  const [size, set] = useState(() => { try { const n = Number(localStorage.getItem(KEY)); return SIZES.includes(n) ? n : 10; } catch { return 10; } });
  return [size, (n) => { set(n); try { localStorage.setItem(KEY, String(n)); } catch { /* for this page only */ } }];
}
/** 1 … 4 5 6 … 25 */
function numbers(page: number, pages: number): (number | null)[] {
  const near = new Set([1, pages, page - 1, page, page + 1, ...(page <= 3 ? [2, 3, 4] : []), ...(page >= pages - 2 ? [pages - 1, pages - 2, pages - 3] : [])].filter((n) => n >= 1 && n <= pages));
  return [...near].sort((a, b) => a - b).flatMap((n, i, l) => (i && n - l[i - 1] > 1 ? [null, n] : [n]));
}

interface Props { page: number; limit: number; total: number; onPage: (page: number) => void; onLimit?: (n: number) => void }
/** Under every long list: which lines are shown, how many at a time, and the pages. */
export default function Pager({ page, limit, total, onPage, onLimit }: Props) {
  const pages = Math.max(1, Math.ceil(total / limit));
  // The last line of the last page was removed, or fewer lines match.
  useEffect(() => { if (total > 0 && page > pages) onPage(pages); }, [page, pages, total, onPage]);
  if (total === 0 || (total <= SIZES[0] && pages === 1)) return total ? <div className="pager"><span>All {total} shown</span></div> : null;
  const at = Math.min(page, pages);
  return (
    <div className="pager">
      <span aria-live="polite">{(at - 1) * limit + 1} to {Math.min(total, at * limit)} of {total}</span>
      {onLimit && <div role="group" aria-label="How many on a page"><span style={{ marginRight: 6 }}>On a page</span>{SIZES.map((n) => <button type="button" key={n} aria-pressed={n === limit} onClick={() => onLimit(n)}>{n}</button>)}</div>}
      {pages > 1 && (
        <div role="navigation" aria-label="Pages">
          <button type="button" aria-label="Page before" disabled={at <= 1} onClick={() => onPage(at - 1)}><Icon name="chevronLeft" /></button>
          {numbers(at, pages).map((n, i) => (n === null ? <span className="dots" key={`d${i}`}>…</span> : <button type="button" key={n} aria-label={`Page ${n}`} aria-current={n === at ? "page" : undefined} onClick={() => onPage(n)}>{n}</button>))}
          <button type="button" aria-label="Next page" disabled={at >= pages} onClick={() => onPage(at + 1)}><Icon name="chevronRight" /></button>
        </div>
      )}
    </div>
  );
}
/** A list that is already here, a page at a time. */
export function usePaged<T>(items: T[], page: number, size: number): T[] {
  const at = Math.min(page, Math.max(1, Math.ceil(items.length / size)));
  return items.slice((at - 1) * size, at * size);
}
/** A list with its pager in one go: what to show now, and what goes under it. While the page is printed the whole list is there. */
export function useList<T>(items: T[]): [T[], ReactNode] {
  const [page, setPage] = useState(1);
  const [size, setSize] = usePageSize();
  const [paper, setPaper] = useState(false);
  useEffect(() => {
    const on = () => flushSync(() => setPaper(true)), off = () => setPaper(false);
    window.addEventListener("beforeprint", on);
    window.addEventListener("afterprint", off);
    return () => { window.removeEventListener("beforeprint", on); window.removeEventListener("afterprint", off); };
  }, []);
  const shown = usePaged(items, page, size);
  return [paper ? items : shown, items.length > SIZES[0] ? <div className="no-print"><Pager page={page} limit={size} total={items.length} onPage={setPage} onLimit={(n) => { setSize(n); setPage(1); }} /></div> : null];
}
