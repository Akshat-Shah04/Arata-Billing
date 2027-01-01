import { useState } from "react";
import { api } from "../api";
import { dayText } from "../money";
import { named } from "../people";
import { clockOf, type Visit, type Visits } from "../work";
import { Row, Rows } from "./Rows";

/** Who is here, who comes back this evening, and who has been served. */
export default function TodayVisits({ v, onChanged, onError, title = "Came in today" }: { v: Visits; onChanged: () => void; onError: (m: string) => void; title?: string }) {
  const [busy, setBusy] = useState(0);
  const act = (x: Visit, what: "done" | "reopen") => { setBusy(x.id); api(`/visits/${x.id}/${what}`, { method: "POST", body: {} }).then(onChanged).catch((e: Error) => onError(e.message)).finally(() => setBusy(0)); };
  const line = (x: Visit) => [x.want_text, x.task_title, x.kept && `kept: ${x.kept.toLowerCase()}`, x.note].filter(Boolean).join(", ");
  const button = (x: Visit) => <button type="button" className="act" disabled={busy === x.id} onClick={() => act(x, x.done_at ? "reopen" : "done")}>{x.done_at ? "Undo" : "Done"}</button>;
  const open = [...v.waiting, ...v.today_later];
  return (
    <Rows title={title} side={v.waiting.length ? `${v.waiting.length} waiting here` : undefined} empty={!open.length && !v.done.length && !v.coming.length} none="Nobody yet. Press “Someone came in” when a client comes without an appointment." cw="92px" dw="168px">
      {v.waiting.map((x) => <Row key={x.id} name={x.client_name} a={named(x)} b={line(x)} c={x.came_on === v.today ? clockOf(x.came_at) : dayText(x.came_on)} tone="warn" d="Waiting here" to={`/clients/${x.client_id}`} act={button(x)} />)}
      {v.today_later.map((x) => <Row key={x.id} name={x.client_name} a={named(x)} b={line(x)} c={x.came_on === v.today ? clockOf(x.came_at) : dayText(x.came_on)} tone={x.for_on < v.today ? "danger" : "info"} d={x.for_on < v.today ? `Was for ${dayText(x.for_on)}` : `Today, ${v.hours_text.replace(/ [ap]m$/, "")}`} to={`/clients/${x.client_id}`} act={button(x)} />)}
      {v.coming.map((x) => <Row key={x.id} name={x.client_name} a={named(x)} b={line(x)} c={dayText(x.came_on)} tone="neutral" d={`On ${dayText(x.for_on)}`} to={`/clients/${x.client_id}`} act={button(x)} />)}
      {v.done.map((x) => <Row key={x.id} name={x.client_name} a={named(x)} b={line(x)} c={clockOf(x.came_at)} tone="ok" d="Done" to={`/clients/${x.client_id}`} act={button(x)} />)}
    </Rows>
  );
}
