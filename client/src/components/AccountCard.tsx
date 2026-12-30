import { useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import type { User } from "../types";
import Message from "./Message";

/** Settings → Your account: your own name, email and password. Every change needs the current password. */
export default function AccountCard({ onSaved, bare = false }: { onSaved?: () => void; bare?: boolean }) {
  const { refresh } = useAuth();
  const [form, setForm] = useState({ full_name: "", email: "", current_password: "", new_password: "", again: "" });
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api<User>("/auth/account")
      .then((u) => {
        setUsername(u.username);
        setForm((f) => ({ ...f, full_name: u.full_name, email: u.email ?? "" }));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const mismatch = form.new_password !== "" && form.again !== "" && form.new_password !== form.again;
  async function save() {
    setBusy(true);
    setMsg("");
    setError("");
    try {
      const { again: _again, new_password, ...rest } = form;
      const r = await api<{ user: User; token: string }>("/auth/account", { method: "PUT", body: { ...rest, ...(new_password ? { new_password } : {}) } });
      refresh(r.user, r.token);
      setForm((f) => ({ ...f, current_password: "", new_password: "", again: "" }));
      onSaved?.();
      setMsg(new_password ? "Saved. Use the new password the next time you log in." : "Your account was saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof form, label: string, type: string, extra: object = {}, hint = "") => (
    <div className="field">
      <label htmlFor={`a-${key}`}>{label}</label>
      <input id={`a-${key}`} type={type} maxLength={key === "email" ? 150 : 100} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} />
      {hint && <div className="hint">{hint}</div>}
    </div>
  );

  return (
    <>
      {!bare && <div className="section-label">Your account</div>}
      <div className={bare ? "" : "card"}>
        {error && <Message kind="error">{error}</Message>}
        {msg && <Message kind="notice">{msg}</Message>}
        <div className="grid">
          {field("full_name", "Your name", "text", {}, username ? `You log in as “${username}”.` : "")}
          {field("email", "Your email", "email", { placeholder: "name@yourfirm.in" }, "“Forgot password” links and test emails go here.")}
        </div>
        <div className="grid" style={{ marginTop: ".85rem" }}>
          {!bare && field("new_password", "New password (optional)", "password", { autoComplete: "new-password" }, "At least 8 characters. Leave empty to keep the present one.")}
          {!bare && field("again", "New password again", "password", { autoComplete: "new-password" }, mismatch ? "The two passwords do not match." : "")}
          {field("current_password", "Current password", "password", { autoComplete: "current-password" }, "Needed to save any change here.")}
        </div>
        <button
          type="button"
          style={{ marginTop: "1rem" }}
          onClick={save}
          disabled={busy || !form.full_name.trim() || !form.current_password || form.new_password !== form.again || (form.new_password !== "" && form.new_password.length < 8)}
        >
          {busy ? "Saving…" : "Save your account"}
        </button>
      </div>
    </>
  );
}
