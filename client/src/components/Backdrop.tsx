import { useEffect } from "react";
import { usePref } from "../prefs";

/** Three faint lines that drift behind the page, and the small light that goes with the mouse. Both can be switched off in Settings. */
export default function Backdrop() {
  return <>{usePref("lines") && <Strands />}{usePref("cursor") && <Spot />}</>;
}
function Strands() {
  return (
    <svg className="strands" viewBox="0 0 1440 900" preserveAspectRatio="none" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M-100 640C220 480 420 760 760 560S1260 300 1560 430" />
      <path vectorEffect="non-scaling-stroke" d="M-100 240C260 360 520 90 860 250S1300 500 1560 300" />
      <path vectorEffect="non-scaling-stroke" d="M-100 860C300 700 640 900 940 740S1340 620 1560 720" />
    </svg>
  );
}
function Spot() {
  // Made by hand, not by React: it moves into whichever dialog is open, and React may only remove what is where it put it.
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "spot";
    el.setAttribute("aria-hidden", "true");
    el.append(document.createElement("span"));
    document.body.append(el);
    const move = (e: PointerEvent) => {
      // A finger needs no light, and covers it.
      if (e.pointerType === "touch") { el.style.opacity = "0"; return; }
      el.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      const t = e.target instanceof Element ? e.target : null;
      el.dataset.on = t?.closest("input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea") ? "type" : t?.closest("button:not(:disabled), a, input, select, summary, label") ? "press" : "";
      el.dataset.down = e.type === "pointerdown" || (e.buttons && e.type !== "pointerup") ? "1" : "";
      // A dialog is above everything else, so the light goes into the one that is open.
      const top = [...document.querySelectorAll("dialog[open]")].pop() ?? document.body;
      if (el.parentElement !== top) top.append(el);
      el.style.opacity = "1";
    };
    const away = () => { el.style.opacity = "0"; };
    const kinds = ["pointermove", "pointerdown", "pointerup"] as const;
    for (const k of kinds) window.addEventListener(k, move, { passive: true });
    document.documentElement.addEventListener("pointerleave", away);
    return () => { for (const k of kinds) window.removeEventListener(k, move); document.documentElement.removeEventListener("pointerleave", away); el.remove(); };
  }, []);
  return null;
}
