import { useEffect, useState } from "react";
import { api, qs } from "../api";
import { formatDate, formatRupees } from "../money";
import Message from "./Message";
import Sheet from "./Sheet";

interface State { stored: boolean; readable: boolean; updated_at: string | null; where: string[] }
const KINDS: [string, string][] = [["bill", "Bills"], ["credit_note", "Credit notes"], ["receipt", "Receipts"], ["statement", "Statements of account"], ["payslip", "Payslips"]];
const NAME: Record<string, string> = { bill: "Bill", credit_note: "Credit note", receipt: "Receipt" };

/** Settings: the signature printed on PDFs, behind the login password, and the check of a document's code. */
export default function SignatureCard() {
  const [s, setS] = useState<State | null>(null);
  const [asking, setAsking] = useState<"upload" | "view" | "remove" | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState("");
  const [error, setError] = useState("");
  const [sheetError, setSheetError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState({ no: "", code: "" });
  const [answer, setAnswer] = useState<{ found: boolean; genuine: boolean; kind?: string; no?: string; name?: string; on?: string; paise?: number; gone?: string | null } | null>(null);
  useEffect(() => { api<State>("/signature").then(setS).catch((e: Error) => setError(e.message)); }, []);
  const ask = (what: typeof asking) => { setPassword(""); setSheetError(""); setNotice(""); setAsking(what); };
  async function go() {
    setBusy(true);
    setSheetError("");
    try {
      if (asking === "upload") {
        const bytes = new Uint8Array(await file!.arrayBuffer());
        let bin = "";
        for (const b of bytes) bin += String.fromCharCode(b);
        setS(await api<State>("/signature", { method: "PUT", body: { image: btoa(bin), password } }));
        setNotice("Signature saved. It prints on the documents ticked below from now on.");
      } else if (asking === "view") {
        const r = await api<{ type: string; image: string }>("/signature/view", { method: "POST", body: { password } });
        setShown(`data:${r.type};base64,${r.image}`);
        setTimeout(() => setShown(""), 30_000);
      } else {
        setS(await api<State>("/signature/remove", { method: "POST", body: { password } }));
        setShown("");
        setNotice("Signature removed. Documents are left blank for signing by hand.");
      }
      setAsking(null);
    } catch (e) { setSheetError((e as Error).message); } finally { setBusy(false); }
  }
  const tick = (k: string, on: boolean) => api<State>("/signature/where", { method: "PUT", body: { where: on ? [...s!.where, k] : s!.where.filter((x) => x !== k) } }).then(setS).catch((e: Error) => setError(e.message));
  if (!s) return error ? <Message kind="error">{error}</Message> : null;
  return (
    <>
      <div className="section-label" id="signature">Signature</div>
      <div className="card">
        {error && <Message kind="error">{error}</Message>}
        {notice && <Message kind="notice">{notice}</Message>}
        {s.stored && !s.readable && <Message kind="warn">The signature was saved on another PC and can&apos;t be used on this one. Upload it again.</Message>}
        <p>{s.stored && s.readable ? "A signature is saved. It is drawn only into PDFs, and those PDFs are closed to editing." : "Sign on white paper, take a clear photo or scan, cut it close, and upload it as a PNG or JPEG. A PNG without a background looks best."}</p>
        <div className="row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
          <label className="btn">{s.stored ? "Replace it" : "Upload signature"}<input type="file" accept="image/png,image/jpeg" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setFile(f); ask("upload"); } }} /></label>
          {s.stored && s.readable && <button type="button" onClick={() => ask("view")}>Show it</button>}
          {s.stored && <button type="button" className="danger" onClick={() => ask("remove")}>Remove</button>}
        </div>
        {shown && <div style={{ background: "#fff", padding: "0.8rem", marginTop: "0.8rem", borderRadius: 8, display: "inline-block" }}><img src={shown} alt="Saved signature" style={{ maxHeight: 90, maxWidth: 260, display: "block" }} /></div>}
        {s.stored && <div className="checks" style={{ marginTop: "0.9rem" }}>{KINDS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={s.where.includes(k)} onChange={(e) => tick(k, e.target.checked)} /> {l}</label>)}</div>}
        <div className="section-label" style={{ marginTop: "1.1rem", paddingLeft: 0 }}>Is this document really ours?</div>
        <form className="row" style={{ flexWrap: "wrap", gap: "0.5rem" }} onSubmit={(e) => { e.preventDefault(); setAnswer(null); api<NonNullable<typeof answer>>(`/signature/check${qs(check)}`).then(setAnswer).catch((x: Error) => setError(x.message)); }}>
          <input aria-label="Bill, credit note or receipt number" placeholder="Number, e.g. 2026-27/0001" style={{ maxWidth: "14rem" }} maxLength={40} value={check.no} onChange={(e) => setCheck({ ...check, no: e.target.value })} />
          <input aria-label="Check code" placeholder="Check code" style={{ maxWidth: "10rem", textTransform: "uppercase" }} maxLength={14} value={check.code} onChange={(e) => setCheck({ ...check, code: e.target.value })} />
          <button disabled={!check.no.trim() || !check.code.trim()}>Check</button>
        </form>
        {answer && (answer.genuine
          ? <Message kind={answer.gone ? "warn" : "notice"}>Genuine. {NAME[answer.kind!]} {answer.no} to {answer.name}, dated {formatDate(answer.on!)}, for {formatRupees(answer.paise!)}. Compare these with the paper.{answer.gone && ` It has since been ${answer.gone}.`}</Message>
          : <Message kind="error">{answer.found ? "The code does not match. Either it was typed wrongly, the document was altered, or the bill was changed after this copy was sent." : "There is no bill, credit note or receipt with that number."}</Message>)}
      </div>
      <p className="section-foot">Each signed bill, credit note and receipt has a check code beside the signature, worked out from its number, name, date and amount. A signature copied on to another paper won&apos;t have the right one. This is a picture of your signature, not a digital signature (DSC). The copies in the client folders are left unsigned.</p>
      <Sheet open={asking !== null} title={asking === "upload" ? "Save this signature" : asking === "view" ? "Show the signature" : "Remove the signature"} subtitle={asking === "upload" ? file?.name : undefined} tone={asking === "remove" ? "danger" : "default"} submitLabel={asking === "upload" ? "Save" : asking === "view" ? "Show" : "Remove"} onClose={() => setAsking(null)} onSubmit={go} busy={busy} submitDisabled={!password}>
        {sheetError && <Message kind="error">{sheetError}</Message>}
        <div className="field"><label htmlFor="sg-pw">Your login password</label><input id="sg-pw" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      </Sheet>
    </>
  );
}
