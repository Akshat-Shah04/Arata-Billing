import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";

/**
 * The way back: the pages opened in this window, in order. The back button goes to the page before, which finds its search,
 * its page number and its place on the screen again (useKept and useScrollPlace).
 */
interface Step { key: string; path: string; title: string }
const KEY = "billing_trail";
let steps: Step[] = [], at = -1;
try { const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); if (Array.isArray(s?.steps)) { steps = s.steps; at = s.at; } } catch { /* starts empty */ }
const listeners = new Set<() => void>();
let shot = { steps, at };
const save = () => { shot = { steps: [...steps], at }; try { sessionStorage.setItem(KEY, JSON.stringify(shot)); } catch { /* only for this page load */ } listeners.forEach((f) => f()); };

/** Names used until a page has said its own. */
const NAMES: Record<string, string> = { status: "Status", clients: "Clients", work: "Work", office: "Office", bills: "Bills", reminders: "Reminders", services: "Services", accounts: "Accounts", reports: "Reports", payroll: "Payroll", settings: "Settings", setup: "Setup", staff: "Staff", activity: "Activity", advances: "Advances", "repeat-bills": "Repeat bills" };
export const nameOf = (path: string) => NAMES[path.split(/[/?]/)[1]] ?? "Status";
/** The menu page a page belongs to: a page opened from a link still has a way up. */
const UP: Record<string, string> = { "repeat-bills": "/bills", advances: "/bills", activity: "/settings", setup: "/settings" };
export const above = (path: string): string | null => { const [pathname, search] = path.split("?"); const [, first, second] = pathname.split("/"); if (first === "settings" && search?.includes("open=")) return "/settings"; return UP[first] ?? (second && first !== "accounts" ? `/${first}` : null); };

/** Called once, by the frame. */
export function useTrail() {
  const loc = useLocation(), how = useNavigationType();
  const path = loc.pathname + loc.search;
  useLayoutEffect(() => {
    const known = steps.findIndex((s) => s.key === loc.key);
    if (known >= 0) { at = known; if (steps[at].path !== path) steps[at] = { ...steps[at], path }; }
    else if (how === "REPLACE" && at >= 0) steps[at] = { ...steps[at], key: loc.key, path, title: steps[at].path.split("?")[0] === loc.pathname ? steps[at].title : nameOf(path) };
    else if (how === "POP") { steps = [{ key: loc.key, path, title: nameOf(path) }]; at = 0; }
    else { steps = [...steps.slice(Math.max(0, at - 40), at + 1), { key: loc.key, path, title: nameOf(path) }]; at = steps.length - 1; }
    save();
  }, [loc.key, path, how, loc.pathname]);
}
/** What the page calls itself, for the path at the top and for the back button of the next page. */
export function setTitle(title: string) {
  if (at >= 0 && steps[at].title !== title) { steps[at] = { ...steps[at], title }; save(); }
}
export function useBack() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const t = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => shot);
  const before = t.steps[t.at - 1];
  const up = above(pathname + search);
  return {
    here: t.steps[t.at]?.title ?? nameOf(pathname), up,
    to: before ? before.title : up ? nameOf(up) : null,
    go: () => { if (before) navigate(-1); else if (up) navigate(up); },
  };
}

/** Like useState, but the value is there again when the person comes back to this page. */
export function useKept<T>(name: string, start: T): [T, (v: T | ((old: T) => T)) => void] {
  const { key, pathname } = useLocation();
  // A page that changes its own address (?status=) gets a new key, so what is kept belongs to the step, not to the key.
  const id = useRef(`kept:${key}:${pathname}:${name}`);
  const [value, set] = useState<T>(() => { try { const s = sessionStorage.getItem(id.current); return s === null ? start : (JSON.parse(s) as T); } catch { return start; } });
  useEffect(() => { try { sessionStorage.setItem(`kept:${key}:${pathname}:${name}`, JSON.stringify(value)); } catch { /* not kept */ } }, [value, key, pathname, name]);
  return [value, set];
}

/** A new page starts at the top. One that was open before comes back to the same place, as soon as its list is long enough. */
export function useScrollPlace() {
  const { key, pathname } = useLocation(), how = useNavigationType();
  const last = useRef(pathname);
  useLayoutEffect(() => {
    const id = `scroll:${key}`;
    const moved = last.current !== pathname;
    last.current = pathname;
    let tries = 0, timer = 0;
    const want = how === "POP" ? Number(sessionStorage.getItem(id) ?? 0) : 0;
    const go = () => { window.scrollTo(0, want); if (Math.abs(window.scrollY - want) > 2 && tries++ < 40) timer = window.setTimeout(go, 50); };
    if (how === "POP" || moved) go();
    const keep = () => { clearTimeout(timer); try { sessionStorage.setItem(id, String(Math.round(window.scrollY))); } catch { /* not kept */ } };
    const stop = () => clearTimeout(timer);
    const start = window.setTimeout(() => window.addEventListener("scrollend", keep, { passive: true }), 100);
    window.addEventListener("wheel", stop, { passive: true });
    return () => { clearTimeout(start); clearTimeout(timer); window.removeEventListener("scrollend", keep); window.removeEventListener("wheel", stop); };
  }, [key, how, pathname]);
}
