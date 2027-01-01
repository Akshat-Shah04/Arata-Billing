-- v1.1.1: who a client is and whom to speak to, people who come in, weekly offs for each person, and records that stay as they were.

-- ---- Clients ---------------------------------------------------------------
ALTER TABLE clients
  ADD COLUMN title TEXT CHECK (title IN ('Mr.', 'Mrs.', 'Ms.', 'Dr.')),
  -- Empty: not said yet. The fourth letter of the PAN then tells a person from a firm.
  ADD COLUMN kind  TEXT CHECK (kind IN ('person', 'proprietorship', 'partnership', 'llp', 'company', 'huf', 'trust', 'firm'));
-- For a firm these are its owners and the people to speak to. Messages go to the one marked is_main.
ALTER TABLE client_contacts
  ADD COLUMN title   TEXT CHECK (title IN ('Mr.', 'Mrs.', 'Ms.', 'Dr.')),
  ADD COLUMN is_main BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX idx_client_contacts_main ON client_contacts (client_id) WHERE is_main;

-- ---- Bills -----------------------------------------------------------------
-- The client's details as printed on the bill. A later change of address or GSTIN does not reach bills already made.
ALTER TABLE bills
  ADD COLUMN to_name    TEXT,
  ADD COLUMN to_address TEXT,
  ADD COLUMN to_city    TEXT,
  ADD COLUMN to_gstin   TEXT,
  ADD COLUMN to_pan     TEXT,
  ADD COLUMN to_phone   TEXT,
  ADD COLUMN to_file_no TEXT;
-- Bills made before this version take the details as they are today: nothing older was kept.
UPDATE bills b SET to_name = c.name, to_address = c.address, to_city = c.city, to_gstin = c.gstin, to_pan = c.pan, to_phone = c.phone, to_file_no = c.file_no
  FROM clients c WHERE c.id = b.client_id;
ALTER TABLE bills ALTER COLUMN to_name SET NOT NULL;

-- ---- Services --------------------------------------------------------------
-- What a service was charged at before, and until when.
CREATE TABLE service_fees (
  id          SERIAL PRIMARY KEY,
  service_id  INTEGER NOT NULL REFERENCES services (id),
  price_paise BIGINT NOT NULL,
  until_on    DATE NOT NULL
);
CREATE INDEX idx_service_fees ON service_fees (service_id, id);
-- The papers this work needs. They are filled in on new work.
CREATE TABLE service_docs (
  service_id  INTEGER NOT NULL REFERENCES services (id),
  doc_type_id INTEGER NOT NULL REFERENCES doc_types (id),
  PRIMARY KEY (service_id, doc_type_id)
);

-- ---- People who come in ----------------------------------------------------
-- Clients come without an appointment. Short things are done at once; longer work is kept for a fixed time of the day.
CREATE TABLE visits (
  id         SERIAL PRIMARY KEY,
  client_id  INTEGER NOT NULL REFERENCES clients (id),
  came_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  came_on    DATE NOT NULL,
  want       TEXT NOT NULL CHECK (want IN ('give', 'ask', 'pay', 'sign', 'talk', 'new')),
  task_id    INTEGER REFERENCES tasks (id) ON DELETE SET NULL,
  -- now: is waiting in the office. later: on for_on, in the time kept for longer work.
  plan       TEXT NOT NULL CHECK (plan IN ('now', 'later')),
  for_on     DATE NOT NULL,
  -- Papers left with us.
  kept       TEXT,
  note       TEXT,
  made_by    TEXT NOT NULL,
  done_at    TIMESTAMPTZ,
  done_by    TEXT
);
CREATE INDEX idx_visits_open ON visits (for_on) WHERE done_at IS NULL;
CREATE INDEX idx_visits_client ON visits (client_id, came_on);
INSERT INTO settings (key, value) VALUES ('visit_from', '16'), ('visit_till', '18'), ('check_days', '15') ON CONFLICT (key) DO NOTHING;

-- ---- Payroll ---------------------------------------------------------------
-- Weekly offs (0 = Sunday) from a day onwards: the office's (no employee), and a person's own. A change adds a row, so the
-- register of an earlier month stays as it was. Days empty: from then on this person has the office's weekly off again.
CREATE TABLE week_offs (
  id          SERIAL PRIMARY KEY,
  employee_id INTEGER REFERENCES employees (id),
  from_on     DATE NOT NULL,
  days        INTEGER[]
);
CREATE UNIQUE INDEX idx_week_offs ON week_offs (COALESCE(employee_id, 0), from_on);
INSERT INTO week_offs (from_on, days) SELECT '1990-01-01', COALESCE((SELECT CASE WHEN value = '' THEN ARRAY[]::int[] ELSE string_to_array(value, ',')::int[] END FROM settings WHERE key = 'attendance_week_off'), ARRAY[0]);
-- Kept with a finalised month, so that an old payslip never changes.
ALTER TABLE payroll_lines
  ADD COLUMN employee_code TEXT,
  ADD COLUMN joined_on     DATE,
  ADD COLUMN bank_last4    TEXT,
  ADD COLUMN parent_name   TEXT,
  ADD COLUMN uan           TEXT,
  -- The full month's salary of that time, before days without pay.
  ADD COLUMN rate_basic_paise BIGINT,
  ADD COLUMN rate_hra_paise   BIGINT,
  ADD COLUMN rate_other_paise BIGINT,
  ADD COLUMN kept          BOOLEAN NOT NULL DEFAULT FALSE;
-- Asked for on a wage slip (Form V under the Code on Wages).
ALTER TABLE employees ADD COLUMN parent_name TEXT, ADD COLUMN uan TEXT;
UPDATE payroll_lines l SET rate_basic_paise = s.basic_paise, rate_hra_paise = s.hra_paise, rate_other_paise = s.other_paise FROM salary_structures s
  WHERE s.employee_id = l.employee_id AND s.effective_month = (SELECT MAX(x.effective_month) FROM salary_structures x WHERE x.employee_id = l.employee_id AND x.effective_month <= l.month);
UPDATE payroll_lines l SET employee_code = e.employee_code, joined_on = e.joined_on FROM employees e WHERE e.id = l.employee_id;
