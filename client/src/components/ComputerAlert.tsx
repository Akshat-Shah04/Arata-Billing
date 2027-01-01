import { Link, useLocation } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../hooks";
import Message from "./Message";

/** On every page of the administrator: a computer in the office asks to be connected, and somebody is standing there waiting. */
export default function ComputerAlert() {
  const { pathname, search } = useLocation();
  const { data } = useLoad(() => api<{ items: { id: number; name: string; code: string }[] }>("/office/computers/waiting"), `waiting|${pathname}`, true);
  if (!data?.items.length || (pathname === "/office" && search.includes("computers"))) return null;
  return <div className="no-print"><Message kind="info"><strong>{data.items.map((w) => `${w.name} (code ${w.code})`).join(", ")} {data.items.length === 1 ? "asks" : "ask"} to be connected.</strong> <Link to="/office?tab=computers">Look at {data.items.length === 1 ? "it" : "them"}</Link></Message></div>;
}
