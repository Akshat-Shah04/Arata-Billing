import { useEffect, useState, type FormEvent } from "react";
import { api, setDevice } from "../api";
import { useAuth } from "../auth";
import BrandMark from "../components/BrandMark";
import Message from "../components/Message";

/** What a computer on the office network shows until the administrator has allowed it. It opens nothing else. */
export default function Connect() {
  const { app, recheck } = useAuth();
  const [name, setName] = useState("");
  const [again, setAgain] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setInterval(() => void recheck(), 4000); return () => clearInterval(t); }, [recheck]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await api<{ key: string }>("/computers/ask", { method: "POST", body: { name } });
      if (!setDevice(r.key)) throw new Error("This browser does not keep anything, so the computer can't be connected. Use a normal window, not a private one.");
      setAgain(false);
      await recheck();
    } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="login-wrap">
      <div className="card attend-card">
        <BrandMark size={56} /><h1>{app.asked && !again ? "Waiting to be allowed" : "Connect this computer"}</h1><p className="lede">{app.name}</p>
        {error && <Message kind="error">{error}</Message>}
        {app.asked && !again ? (
          <>
            <div className="connect-code" aria-label="Code">{app.asked.code}</div>
            <p>On the main computer, the administrator opens <strong>Office, Computers</strong> and allows <strong>{app.asked.name}</strong> with this code.</p>
            <p className="muted small">This page then opens by itself.</p>
            <button className="link" onClick={() => { setName(app.asked!.name); setAgain(true); }}>Change the name</button>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="field"><label htmlFor="c-name">Name of this computer</label><input id="c-name" autoFocus autoComplete="off" maxLength={80} placeholder="e.g. Reception" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <button className="primary" style={{ width: "100%", marginTop: "1rem" }} disabled={busy || !name.trim()}>Ask to connect</button>
          </form>
        )}
      </div>
    </div>
  );
}
