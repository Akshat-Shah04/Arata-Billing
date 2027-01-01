// Light, dark or what the computer uses. Light and dark are remembered on this computer. <html> always says which one is shown.
import { useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";
const KEY = "billing_theme";
const BAR_COLOR = { light: "#dfe6ef", dark: "#000000" };
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

let choice: ThemeChoice = "system";
try { const v = localStorage.getItem(KEY); if (v === "light" || v === "dark") choice = v; } catch { /* storage is blocked: the computer's setting */ }
const shown = () => (choice === "system" ? (dark.matches ? "dark" : "light") : choice);

function show() {
  document.documentElement.setAttribute("data-theme", shown());
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => { m.content = BAR_COLOR[shown()]; });
  listeners.forEach((f) => f());
}
export function initTheme() {
  show();
  dark.addEventListener("change", show);
}
export function applyTheme(next: ThemeChoice) {
  choice = next;
  try { if (next === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch { /* holds until the page is closed */ }
  show();
}
const on = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };
export const useTheme = () => useSyncExternalStore(on, shown);
export const useThemeChoice = () => useSyncExternalStore(on, () => choice);
