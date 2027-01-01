-- v0.6: attendance for the staff. Every day can be marked, not only the exceptions; there are weekly offs and holidays; and
-- staff can mark themselves present on an approved computer with a PIN. They still have no accounts.
ALTER TABLE attendance DROP CONSTRAINT attendance_status_check;
ALTER TABLE attendance ADD CONSTRAINT attendance_status_check CHECK (status IN ('P', 'A', 'H', 'L'));   -- P: present
-- Marked by the employee on the staff page, not by the administrator.
ALTER TABLE attendance ADD COLUMN by_self BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE employees ADD COLUMN pin_hash TEXT;

CREATE TABLE holidays (
  day  DATE PRIMARY KEY,
  name TEXT NOT NULL
);

-- Computers allowed to show the staff page. Only a hash of each one's key is kept.
CREATE TABLE attendance_devices (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  key_hash   TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES ('attendance_week_off', '0'), ('attendance_self', 'false') ON CONFLICT (key) DO NOTHING;
