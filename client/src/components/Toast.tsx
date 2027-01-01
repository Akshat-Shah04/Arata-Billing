import { useEffect } from "react";

/** Says what was just done, at the foot of the screen, and goes away by itself. */
export default function Toast({ text, act, onClose }: { text: string; act?: { word: string; go: () => void }; onClose: () => void }) {
  useEffect(() => { if (!text) return; const t = setTimeout(onClose, act ? 8000 : 4500); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [text]);
  if (!text) return null;
  return <div className="toast no-print" role="status"><span>{text}</span>{act && <button type="button" className="small-btn" onClick={() => { act.go(); onClose(); }}>{act.word}</button>}</div>;
}
