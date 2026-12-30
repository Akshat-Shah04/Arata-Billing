import { useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import Icon from "./Icon";
import Message from "./Message";

type Provider = "google" | "microsoft" | "microsoft-personal" | "zoho" | "other";
interface Detected { provider: Provider; host: string; port: number; secure: boolean }

const NAMES: [Provider, string][] = [["google", "Gmail or Google Workspace"], ["zoho", "Zoho Mail"], ["microsoft", "Microsoft 365"], ["other", "Someone else"]];
const DEFAULTS: Record<Provider, Omit<Detected, "provider">> = {
  google: { host: "smtp.gmail.com", port: 587, secure: false },
  zoho: { host: "smtppro.zoho.in", port: 587, secure: false },
  microsoft: { host: "smtp.office365.com", port: 587, secure: false },
  "microsoft-personal": { host: "", port: 587, secure: false },
  other: { host: "", port: 587, secure: false },
};

/** One numbered step with a line down to the next. */
function Step({ n, title, done = false, children }: { n: number; title: string; done?: boolean; children?: React.ReactNode }) {
  return (
    <li className={done ? "done" : ""}>
      <span className="step-no" aria-hidden="true">
        {done ? <Icon name="check" /> : n}
      </span>
      <div className="grow">
        <strong>{title}</strong>
        {children && <div className="step-body">{children}</div>}
      </div>
    </li>
  );
}
const Open = ({ href, children }: { href: string; children: string }) => (
  <a className="btn" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

/**
 * Sets up email one step at a time, in plain words. Only the email address and an app password are typed: the server's name,
 * port and security are worked out. It finishes by sending a real test email, so "done" means it works.
 */
export default function EmailGuide({ onDone }: { onDone?: () => void }) {
  const { app } = useAuth();
  const [email, setEmail] = useState("");
  const [d, setD] = useState<Detected | null>(null);
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<"" | "find" | "save">("");
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");

  const letters = password.replace(/\s/g, "");
  const google = d?.provider === "google";
  const looksWrong = google && password !== "" && !/^[a-z]{16}$/i.test(letters);

  async function find() {
    setBusy("find");
    setError("");
    try {
      setD(await api<Detected>("/settings/mail/detect", { method: "POST", body: { email } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function finish() {
    if (!d) return;
    setBusy("save");
    setError("");
    try {
      const org = (await api<{ org_name: string }>("/settings")).org_name.replace(/[<>"]/g, "").trim();
      const now = await api<{ app_url: string }>("/settings/mail");
      await api("/settings/mail", {
        method: "PUT",
        body: { smtp_host: d.host, smtp_port: d.port, smtp_secure: d.secure, smtp_user: email, smtp_password: google ? letters : password, smtp_from: org ? `${org} <${email}>` : email, app_url: now.app_url || window.location.origin },
      });
      const r = await api<{ sent_to: string }>("/settings/mail/test", { method: "POST", body: { to: email } });
      setSentTo(r.sent_to);
      setPassword("");
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (sentTo)
    return (
      <Message kind="notice">
        Email is working. A test email was sent to <strong>{sentTo}</strong>. Open that mailbox to see it (look in Spam too, the first time).
      </Message>
    );

  const passwordBox = (label: string) => (
    <>
      <label htmlFor="eg-pass">{label}</label>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input id="eg-pass" type={show ? "text" : "password"} autoComplete="new-password" maxLength={300} value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="button" onClick={() => setShow(!show)}>
          {show ? "Hide" : "Show"}
        </button>
      </div>
      {looksWrong && (
        <div className="hint" style={{ color: "var(--danger)" }}>
          {letters.length === 16 ? "An app password has letters only." : `An app password has 16 letters; this has ${letters.length}.`} Your normal Gmail password will not work here.
        </div>
      )}
      {google && password !== "" && !looksWrong && (
        <div className="hint" style={{ color: "var(--ok)" }}>
          16 letters: that looks right.
        </div>
      )}
    </>
  );
  const last = (n: number) => (
    <Step n={n} title="Save, and send a test email">
      <p>It goes to {email}, to prove that everything works.</p>
      <button type="button" className="primary" disabled={busy !== "" || !password || looksWrong || !d?.host} onClick={finish}>
        <Icon name="mail" />
        {busy === "save" ? "Sending the test…" : "Save and send a test"}
      </button>
    </Step>
  );

  return (
    <>
      {error && <Message kind="error">{error}</Message>}
      <ol className="steps">
        <Step n={1} title="Which email address should send your emails?" done={!!d}>
          {d ? (
            <p>
              {email}{" "}
              <button type="button" className="link" onClick={() => { setD(null); setError(""); }}>
                Change
              </button>
            </p>
          ) : (
            <>
              <p>Receipts, payment reminders and payslips will come from this address.</p>
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <input
                  aria-label="Email address that sends"
                  type="email"
                  maxLength={150}
                  placeholder="office@yourfirm.in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value.trim())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void find();
                    }
                  }}
                />
                <button type="button" className="primary" disabled={busy !== "" || !/^\S+@\S+\.\S+$/.test(email)} onClick={find}>
                  {busy === "find" ? "Checking…" : "Next"}
                </button>
              </div>
            </>
          )}
        </Step>

        {d && (
          <>
            <Step n={2} title="Who runs this mailbox?" done={d.provider !== "other" && d.provider !== "microsoft-personal"}>
              <div className="row" role="radiogroup" aria-label="Email provider">
                {NAMES.map(([key, name]) => (
                  <button type="button" key={key} role="radio" aria-checked={d.provider === key} className={d.provider === key ? "primary" : ""} onClick={() => setD({ provider: key, ...DEFAULTS[key] })}>
                    {name}
                  </button>
                ))}
              </div>
              {d.provider === "other" && <p>We could not tell from the address. If you read this mail at mail.google.com choose Gmail; at mail.zoho.in choose Zoho.</p>}
            </Step>

            {google && (
              <>
                <Step n={3} title="Turn on 2-Step Verification in Google">
                  <p>Google gives app passwords only when this is on. If your phone already asks you to confirm when you log in to Google, it is on: go to step 4.</p>
                  <Open href="https://myaccount.google.com/signinoptions/twosv">Open 2-Step Verification</Open>
                </Step>
                <Step n={4} title="Make an app password">
                  <p>
                    Log in as <strong>{email}</strong>. Type <strong>{app.name}</strong> as the app name and press Create. Google shows 16 letters once: copy them.
                  </p>
                  <Open href="https://myaccount.google.com/apppasswords">Open App passwords</Open>
                  <details className="disclosure">
                    <summary>
                      <Icon name="chevronRight" />
                      It says the setting is not available
                    </summary>
                    <p>Either 2-Step Verification is still off (step 3), or this is a firm account and its Google Workspace administrator does not allow app passwords. In that case use another Gmail address to send from.</p>
                  </details>
                </Step>
                <Step n={5} title="Paste the 16 letters here">{passwordBox("App password (not your normal Gmail password)")}</Step>
                {last(6)}
              </>
            )}

            {d.provider === "zoho" && (
              <>
                <Step n={3} title="Make an app password in Zoho">
                  <p>
                    Log in as <strong>{email}</strong>, open Security, then App Passwords, and press Generate New Password. Name it <strong>{app.name}</strong> and copy what Zoho shows.
                  </p>
                  <Open href="https://accounts.zoho.in/home#security/app_password">Open Zoho security</Open>
                </Step>
                <Step n={4} title="Paste it here">{passwordBox("Zoho app password")}</Step>
                {last(5)}
              </>
            )}

            {d.provider === "microsoft" && (
              <>
                <Step n={3} title="Ask for permission first">
                  <p>
                    Microsoft is switching off password login for programs like this one. It works only if your Microsoft 365 administrator allows “Authenticated SMTP” for this mailbox, and Microsoft plans to end it. If you have a Gmail address, sending from
                    that is easier and will keep working.
                  </p>
                </Step>
                <Step n={4} title="Type the mailbox’s password">{passwordBox("Password, or app password if two-step login is on")}</Step>
                {last(5)}
              </>
            )}

            {d.provider === "microsoft-personal" && (
              <Step n={3} title="Use another address">
                <p>Outlook.com, Hotmail and Live addresses no longer let programs send email with a password. Press Change in step 1 and use a Gmail address or your firm’s own address.</p>
              </Step>
            )}

            {d.provider === "other" && (
              <>
                <Step n={3} title="Ask your email provider for the outgoing mail (SMTP) details">
                  <p>Whoever set up your firm’s email or website can give you these. You can send them this line: “Please give me the SMTP server name, port and password for {email}.”</p>
                  <div className="grid" style={{ gridTemplateColumns: "2fr 1fr" }}>
                    <div className="field">
                      <label htmlFor="eg-host">Server name</label>
                      <input id="eg-host" maxLength={200} placeholder="e.g. mail.yourfirm.in" value={d.host} onChange={(e) => setD({ ...d, host: e.target.value.trim() })} />
                    </div>
                    <div className="field">
                      <label htmlFor="eg-port">Port</label>
                      <select id="eg-port" value={d.port} onChange={(e) => setD({ ...d, port: Number(e.target.value), secure: e.target.value === "465" })}>
                        <option value={587}>587</option>
                        <option value={465}>465</option>
                      </select>
                    </div>
                  </div>
                </Step>
                <Step n={4} title="Type the mailbox’s password">{passwordBox("Password")}</Step>
                {last(5)}
              </>
            )}
          </>
        )}
      </ol>
    </>
  );
}
