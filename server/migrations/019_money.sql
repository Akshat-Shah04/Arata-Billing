-- v0.6: TDS deducted by clients, advances, and repeat bills.

-- ---- Advances ------------------------------------------------------------
-- Money received before there is a bill. It is used up by payments with the method 'advance'. Never deleted: a wrong one is voided.
CREATE TABLE advances (
  id           SERIAL PRIMARY KEY,
  adv_no       TEXT NOT NULL UNIQUE,
  client_id    INTEGER NOT NULL REFERENCES clients (id),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  received_on  DATE NOT NULL,
  method       TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'cheque', 'card', 'other')),
  reference    TEXT,
  notes        TEXT,
  created_by   INTEGER NOT NULL REFERENCES users (id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at    TIMESTAMPTZ,
  voided_by    INTEGER REFERENCES users (id),
  void_reason  TEXT
);
CREATE INDEX idx_advances_client ON advances (client_id);

-- ---- Payments: two ways a bill is settled without money coming in that day ----
--   'tds'      the client kept back income tax and deposits it against the firm's PAN
--   'advance'  set off against an advance received earlier
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('cash', 'upi', 'bank_transfer', 'cheque', 'card', 'other', 'tds', 'advance'));
ALTER TABLE payments ADD COLUMN advance_id INTEGER REFERENCES advances (id);
ALTER TABLE payments ADD CONSTRAINT payments_advance_check CHECK ((method = 'advance') = (advance_id IS NOT NULL));
-- TDS only: the day it was found in Form 26AS.
ALTER TABLE payments ADD COLUMN tds_seen_on DATE;

-- ---- Repeat bills --------------------------------------------------------
CREATE TABLE repeat_bills (
  id           SERIAL PRIMARY KEY,
  client_id    INTEGER NOT NULL REFERENCES clients (id),
  items        JSONB NOT NULL,
  notes        TEXT,
  every_months INTEGER NOT NULL CHECK (every_months IN (1, 3, 6, 12)),
  -- The day of the month it was set up for, so a bill of the 31st comes back to the 31st after February.
  on_day       INTEGER NOT NULL CHECK (on_day BETWEEN 1 AND 31),
  next_on      DATE NOT NULL,
  ends_on      DATE,
  -- true: the bill is made by itself. false: it waits for approval.
  automatic    BOOLEAN NOT NULL DEFAULT FALSE,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  last_error   TEXT,
  created_by   INTEGER NOT NULL REFERENCES users (id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE bills ADD COLUMN repeat_id INTEGER REFERENCES repeat_bills (id);
