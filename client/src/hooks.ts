import { useCallback, useEffect, useRef, useState } from "react";
import { apiBlob } from "./api";

/** A URL the browser can show for the firm's logo (or null if there is none). `version` reloads it when it changes. */
export function useLogoUrl(hasLogo: boolean | undefined, version: number | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hasLogo) {
      setUrl(null);
      return;
    }
    let current = true;
    let made: string | null = null;
    apiBlob("/settings/logo")
      .then((blob) => {
        if (!current) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => current && setUrl(null));
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [hasLogo, version]);
  return url;
}

/** Returns `value` only after it has stopped changing for `ms` (so we do not search on every keystroke). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const CHANGED = "office-changed";
/** Something on this screen turned out to be out of date: everything that is live loads again. */
export const tellChanged = () => window.dispatchEvent(new Event(CHANGED));
/** Several people work at the same time: runs `load` every 20 seconds while the page is looked at, and when it is looked at again. */
export function useLive(load: () => void, on = true) {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!on) return;
    const again = () => { if (!document.hidden) latest.current(); };
    const t = setInterval(again, 20_000);
    document.addEventListener("visibilitychange", again);
    window.addEventListener(CHANGED, again);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", again); window.removeEventListener(CHANGED, again); };
  }, [on]);
}

/**
 * Loads data whenever `key` changes. Ignores answers that arrive after a newer request started. With `live`, what others
 * change on their computers appears by itself; that happens quietly, so a lost connection never takes away what is shown.
 */
export function useLoad<T>(load: () => Promise<T>, key: string, live = false) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    load()
      .then((d) => {
        if (current) {
          setData(d);
          setError("");
        }
      })
      .catch((e: Error) => current && setError(e.message))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  const now = useRef("");
  now.current = `${key}|${tick}`;
  useLive(() => { const asked = now.current; load().then((d) => { if (now.current === asked) { setData(d); setError(""); } }).catch(() => {}); }, live);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}
