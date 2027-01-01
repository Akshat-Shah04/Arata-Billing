import { useState } from "react";
import { api } from "../api";
import type { ClientGroup } from "../types";
import Message from "./Message";
import Sheet from "./Sheet";

/** Add, rename and remove groups (e.g. families). Removing a group never touches its clients or their bills. */
export default function GroupsSheet({ open, groups, onClose, onChanged, onShow, onLedger }: {
  open: boolean;
  groups: ClientGroup[];
  onClose: () => void;
  onChanged: () => void;
  onShow: (g: ClientGroup) => void;
  onLedger: (g: ClientGroup) => void;
}) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} wide title="Families and groups" subtitle="Group family members (and their HUF) to see them together and send one combined ledger. Each member stays a separate client with their own bills." onClose={onClose}>
      {error && <Message kind="error">{error}</Message>}
      <div className="row" style={{ flexWrap: "nowrap", marginBottom: "1rem" }}>
        <input aria-label="New group name" placeholder="New group, e.g. Shah family" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <button
          type="button"
          className="primary"
          disabled={busy || !name.trim()}
          onClick={async () => (await run(() => api("/client-groups", { method: "POST", body: { name } }))) && setName("")}
        >
          Add group
        </button>
      </div>
      <ul className="list">
        {groups.map((g) => (
          <li key={g.id}>
            <div className="grow">
              {renaming?.id === g.id ? (
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <input aria-label="Group name" autoFocus maxLength={100} value={renaming.name} onChange={(e) => setRenaming({ id: g.id, name: e.target.value })} />
                  <button type="button" disabled={busy || !renaming.name.trim()} onClick={async () => (await run(() => api(`/client-groups/${g.id}`, { method: "PUT", body: { name: renaming.name, notes: g.notes } }))) && setRenaming(null)}>
                    Save
                  </button>
                  <button type="button" className="link" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <>
                  <div className="title">{g.name}</div>
                  <div className="meta">
                    {g.member_count} {g.member_count === 1 ? "client" : "clients"}
                  </div>
                </>
              )}
            </div>
            {renaming?.id !== g.id && (
              <div className="nowrap">
                <button type="button" className="link" onClick={() => onShow(g)}>
                  Show
                </button>
                <button type="button" className="link" onClick={() => onLedger(g)}>
                  Statement
                </button>
                <button type="button" className="link" onClick={() => setRenaming({ id: g.id, name: g.name })}>
                  Rename
                </button>
                <button
                  type="button"
                  className="link danger"
                  onClick={() =>
                    window.confirm(`Remove the group "${g.name}"?\n\nIts ${g.member_count} clients and all their bills stay exactly as they are; they just won't be grouped.`) &&
                    run(() => api(`/client-groups/${g.id}`, { method: "DELETE" }))
                  }
                >
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
        {!groups.length && <li className="muted small">No groups yet.</li>}
      </ul>
    </Sheet>
  );
}
