/**
 * Puts text on the clipboard. Browsers allow the modern way only on the main computer itself or over https; on another computer
 * of the office network the older way is used. Throws when neither works, so that nobody is told "copied" when it was not.
 */
export async function copyText(text: string): Promise<void> {
  try { if (window.isSecureContext && navigator.clipboard) { await navigator.clipboard.writeText(text); return; } } catch { /* the older way */ }
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  Object.assign(box.style, { position: "fixed", left: "0", top: "0", opacity: "0" });
  const at = document.activeElement as HTMLElement | null;
  ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(box);
  box.select();
  box.setSelectionRange(0, text.length);
  const done = document.execCommand("copy");
  box.remove();
  at?.focus();
  if (!done) throw new Error("This browser did not let the words be copied. Select them and press Ctrl+C.");
}
