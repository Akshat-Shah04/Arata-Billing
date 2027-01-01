import { useSyncExternalStore } from "react";

/** Choices about the look, kept on each computer. */
const KEYS = { cursor: "billing_cursor_light", lines: "billing_moving_lines" } as const;
export type Pref = keyof typeof KEYS;
const listeners = new Set<() => void>();
const read = (k: Pref) => { try { return localStorage.getItem(KEYS[k]) !== "off"; } catch { return true; } };
const now = { cursor: read("cursor"), lines: read("lines") };

export function setPref(k: Pref, on: boolean) {
  now[k] = on;
  try { if (on) localStorage.removeItem(KEYS[k]); else localStorage.setItem(KEYS[k], "off"); } catch { /* holds until the page is closed */ }
  listeners.forEach((f) => f());
}
export const usePref = (k: Pref) => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => now[k]);
