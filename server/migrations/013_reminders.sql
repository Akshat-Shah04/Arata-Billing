-- v0.5: reminders for unpaid and overdue bills, by email (automatic or by hand) and on WhatsApp (sent by hand).

-- A client, or one disputed bill, can be left out of all reminders.
ALTER TABLE clients ADD COLUMN reminders_off BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bills   ADD COLUMN reminders_off BOOLEAN NOT NULL DEFAULT FALSE;

-- One row per message. A message covers one client and lists one or more of their bills.
CREATE TABLE reminders (
  id           SERIAL PRIMARY KEY,
  client_id    INTEGER NOT NULL REFERENCES clients (id),
  channel      TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  -- "sent": the mail server accepted it. "opened": WhatsApp was opened with the message ready (WhatsApp does not
  -- tell us whether it was then sent). "failed": the mail server refused it, see error.
  status       TEXT NOT NULL CHECK (status IN ('sent', 'opened', 'failed')),
  automatic    BOOLEAN NOT NULL DEFAULT FALSE,
  sent_to      TEXT,
  message      TEXT NOT NULL,
  error        TEXT,
  total_paise  BIGINT NOT NULL,
  sent_on      DATE NOT NULL,
  created_by   INTEGER REFERENCES users (id),   -- empty for automatic emails
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_reminders_client ON reminders (client_id, id);

CREATE TABLE reminder_bills (
  reminder_id   INTEGER NOT NULL REFERENCES reminders (id),
  bill_id       INTEGER NOT NULL REFERENCES bills (id),
  balance_paise BIGINT NOT NULL,       -- what was due on the bill when the message was made
  overdue       BOOLEAN NOT NULL,
  PRIMARY KEY (reminder_id, bill_id)
);
CREATE INDEX idx_reminder_bills_bill ON reminder_bills (bill_id);

-- Automatic emails stay off until an administrator switches them on.
INSERT INTO settings (key, value) VALUES
  ('reminder_email_on', 'false'),
  ('reminder_days_before', '3'),
  ('reminder_every_days', '7'),
  ('reminder_max_per_bill', '4'),
  ('reminder_hour', '10'),
  ('reminder_skip_sunday', 'true')
ON CONFLICT (key) DO NOTHING;
