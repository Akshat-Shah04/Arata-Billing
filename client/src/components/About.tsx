import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../auth";
import { api } from "../api";
import { useLoad } from "../hooks";
import { copyText } from "../copy";
import { formatDate } from "../money";
import Message from "./Message";
import { Row, Rows } from "./Rows";
import Sheet from "./Sheet";

type Doc = "terms" | "privacy" | "third-party-notices";
const TITLES: Record<Doc, string> = { terms: "Terms of use", privacy: "Your clients' data", "third-party-notices": "Open-source parts" };

/** The legal texts are plain files, the same ones the installer shows: a line at the margin is a heading, indented lines run on. */
function Words({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push(<p key={out.length}>{para.join(" ")}</p>); para = []; } };
  for (const line of text.split("\n").slice(2)) {
    if (!line.trim()) flush();
    else if (/^\S/.test(line) && !/^\d+\. /.test(line) && /^[A-Z"(]/.test(line) && line.length < 60) { flush(); out.push(<h3 key={out.length}>{line}</h3>); }
    else if (/^\d+\. /.test(line)) { flush(); out.push(<h3 key={out.length}>{line}</h3>); }
    else if (/^\s+\d+\. /.test(line)) { flush(); para.push(line.trim()); }
    else para.push(line.trim());
  }
  flush();
  return <div className="legal">{out}</div>;
}

/** Settings: the version, and what the software may and may not be used for. */
export default function About() {
  const { app } = useAuth();
  const up = useLoad(() => api<{ on: boolean; newer: boolean; latest: string | null; current: string; url: string | null; checked_at: string | null }>("/update"), "update").data;
  const [open, setOpen] = useState<Doc | null>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!open) return;
    setText("");
    setNote("");
    fetch(`/legal/${open}.txt`).then((r) => (r.ok ? r.text() : Promise.reject())).then((t) => setText(t.replaceAll("{{APP}}", app.name).replaceAll("{{VERSION}}", __APP_VERSION__))).catch(() => setText("\n\nThis text could not be opened. It is also in the folder the software is installed in."));
  }, [open, app.name]);
  const notice = text.split("lawyer)")[1]?.split("\n\n\n")[0]?.replace(/\n\s+/g, " ").trim();
  return (
    <>
      <Rows title="Version" dw="190px">
        <Row icon="again" a={`Version ${up?.current ?? __APP_VERSION__}`} b={up?.newer ? `Version ${up.latest} is out. Your data stays, and a backup is made before the update.` : up?.checked_at ? `Looked for a newer one on ${formatDate(up.checked_at.slice(0, 10))}` : "Made by Akshat Shah"} tone={up?.newer ? "warn" : "ok"} d={up?.newer ? "Newer one is out" : "The newest known"}
          act={up?.newer && up.url ? <a className="btn act" href={up.url} target="_blank" rel="noreferrer">Where to get it</a> : undefined} />
      </Rows>
      <Rows title="Licence and terms">
        <Row icon="book" a="Terms of use" b="What you may do with it, and what it does not promise" onClick={() => setOpen("terms")} />
        <Row icon="shield" a="Your clients' data" b="What is kept, where, what leaves the computer, and a notice for clients" onClick={() => setOpen("privacy")} />
        <Row icon="list" a="Open-source parts" b="The parts by others, with their licences" onClick={() => setOpen("third-party-notices")} />
      </Rows>
      <p className="section-foot" style={{ marginTop: 0 }}>Tax, salaries and legal dates are worked out from the rules known when this version was made. Check them on the official portal before you file or pay.</p>
      <Sheet open={open !== null} wide title={open ? TITLES[open] : ""} onClose={() => setOpen(null)}>
        {note && <Message kind="notice">{note}</Message>}
        {open === "privacy" && notice && <div className="row" style={{ marginBottom: "0.8rem" }}><button type="button" onClick={() => void copyText(notice).then(() => setNote("The notice for clients is copied. Put in the name, mobile and email.")).catch((e: Error) => setNote(e.message))}>Copy the notice for clients</button></div>}
        {!text ? <p className="muted">Loading…</p> : open === "third-party-notices" ? <pre className="legal">{text}</pre> : <Words text={text} />}
      </Sheet>
    </>
  );
}
