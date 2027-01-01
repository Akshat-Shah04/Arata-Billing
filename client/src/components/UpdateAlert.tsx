import { api } from "../api";
import { useLoad } from "../hooks";
import Message from "./Message";

/** For the administrator: a newer version is out. Nothing is installed by itself. */
export default function UpdateAlert() {
  const { data: u } = useLoad(() => api<{ newer: boolean; latest: string | null; current: string; note: string | null; url: string | null }>("/update"), "update");
  if (!u?.newer) return null;
  return <Message kind="info"><strong>Version {u.latest} is out.</strong> You have {u.current}. {u.note} {u.url && <a href={u.url} target="_blank" rel="noreferrer">Where to get it</a>} Your data stays as it is, and a backup is made before the update.</Message>;
}
