-- v0.6: opening balances, the work tracker with its document checklist, and the register of digital signature certificates (DSC).

-- What a client owed before this software was used. Kept as a bill of its own number series (OB/...), so it can be paid,
-- reminded and reported like any other due, but it is never counted as fees billed.
ALTER TABLE bills ADD COLUMN is_opening BOOLEAN NOT NULL DEFAULT FALSE;

-- ---- Work ----------------------------------------------------------------
CREATE TABLE doc_types (
  id        SERIAL PRIMARY KEY,
  name      TEXT NOT NULL,
  -- true: one copy serves all of a client's work (PAN card). Once received it is ticked on every task.
  -- false: needed afresh for each task (bank statement).
  shared    BOOLEAN NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE UNIQUE INDEX idx_doc_types_name ON doc_types (lower(name));
INSERT INTO doc_types (name, shared) VALUES
  ('PAN card', TRUE), ('Aadhaar card', TRUE), ('Bank account details (cancelled cheque)', TRUE), ('GST certificate', TRUE),
  ('Photograph', TRUE), ('Address proof', TRUE), ('Partnership deed or incorporation papers', TRUE),
  ('Bank statement', FALSE), ('Form 16', FALSE), ('Interest certificate', FALSE), ('Investment proofs', FALSE),
  ('Capital gains statement', FALSE), ('Loan statement', FALSE), ('Rent details', FALSE), ('Sales bills', FALSE), ('Purchase bills', FALSE);

CREATE TABLE tasks (
  id         SERIAL PRIMARY KEY,
  client_id  INTEGER NOT NULL REFERENCES clients (id),
  title      TEXT NOT NULL,
  fy_start   INTEGER CHECK (fy_start BETWEEN 1990 AND 2200),
  due_on     DATE,
  status     TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  done_on    DATE,
  -- The work is not charged separately (part of a yearly fee, or free), so it is not listed as waiting for a bill.
  no_bill    BOOLEAN NOT NULL DEFAULT FALSE,
  bill_id    INTEGER REFERENCES bills (id),
  notes      TEXT,
  asked_on   DATE,
  created_by INTEGER NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX idx_tasks_client ON tasks (client_id);

-- The documents a task needs. received_on is used only for documents that are not shared.
CREATE TABLE task_docs (
  task_id     INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  doc_type_id INTEGER NOT NULL REFERENCES doc_types (id),
  received_on DATE,
  PRIMARY KEY (task_id, doc_type_id)
);
-- Shared documents a client has given. Only the fact that it was received is kept, never the number on it.
CREATE TABLE client_docs (
  client_id   INTEGER NOT NULL REFERENCES clients (id),
  doc_type_id INTEGER NOT NULL REFERENCES doc_types (id),
  received_on DATE NOT NULL,
  PRIMARY KEY (client_id, doc_type_id)
);

-- ---- DSC register ----------------------------------------------------------
CREATE TABLE dsc (
  id         SERIAL PRIMARY KEY,
  client_id  INTEGER NOT NULL REFERENCES clients (id),
  holder     TEXT NOT NULL,
  label      TEXT,
  expires_on DATE NOT NULL,
  -- NULL: the token is in this office. Otherwise who has it.
  held_by    TEXT,
  kept_at    TEXT,
  notes      TEXT,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE dsc_moves (
  id       SERIAL PRIMARY KEY,
  dsc_id   INTEGER NOT NULL REFERENCES dsc (id) ON DELETE CASCADE,
  moved_on DATE NOT NULL,
  held_by  TEXT,
  note     TEXT,
  moved_by INTEGER NOT NULL REFERENCES users (id)
);
