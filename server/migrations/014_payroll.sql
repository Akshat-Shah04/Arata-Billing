-- v0.5: payroll for employees, and remuneration of the firm's partners (kept apart: it is not salary).

CREATE TABLE employees (
  id                  SERIAL PRIMARY KEY,
  name                TEXT NOT NULL,
  employee_code       TEXT,
  designation         TEXT,
  mobile              TEXT,
  email               TEXT,
  pan                 TEXT,
  joined_on           DATE NOT NULL,
  left_on             DATE,
  -- "new": tax is worked out from the slabs. "old": the monthly TDS is typed in.
  tax_regime          TEXT NOT NULL DEFAULT 'new' CHECK (tax_regime IN ('new', 'old')),
  bank_account_number TEXT,
  bank_ifsc           TEXT,
  upi_id              TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (left_on IS NULL OR left_on >= joined_on)
);

-- Full-month pay from a given month onwards. A raise adds a row, so past months keep the pay they were worked out on.
CREATE TABLE salary_structures (
  id              SERIAL PRIMARY KEY,
  employee_id     INTEGER NOT NULL REFERENCES employees (id),
  effective_month DATE NOT NULL,        -- always the 1st of a month
  basic_paise     BIGINT NOT NULL CHECK (basic_paise >= 0),
  hra_paise       BIGINT NOT NULL DEFAULT 0 CHECK (hra_paise >= 0),
  other_paise     BIGINT NOT NULL DEFAULT 0 CHECK (other_paise >= 0),
  UNIQUE (employee_id, effective_month)
);

-- Only the exceptions are stored: a day with no row is a normal day (worked, weekly off or holiday).
-- Absences reduce the salary by themselves only when the setting payroll_cut_absence is on.
CREATE TABLE attendance (
  employee_id INTEGER NOT NULL REFERENCES employees (id),
  day         DATE NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('A', 'H', 'L')),   -- absent, half day, paid leave
  PRIMARY KEY (employee_id, day)
);

CREATE TABLE salary_advances (
  id             SERIAL PRIMARY KEY,
  employee_id    INTEGER NOT NULL REFERENCES employees (id),
  given_on       DATE NOT NULL,
  amount_paise   BIGINT NOT NULL CHECK (amount_paise > 0),
  recovery_paise BIGINT NOT NULL CHECK (recovery_paise > 0),     -- to take back each month
  method         TEXT NOT NULL,
  reference      TEXT,
  notes          TEXT,
  voided_at      TIMESTAMPTZ,
  created_by     INTEGER NOT NULL REFERENCES users (id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What was typed in for one employee in one month (empty tds / recovery = worked out by the software).
CREATE TABLE payroll_inputs (
  month            DATE NOT NULL,
  employee_id      INTEGER NOT NULL REFERENCES employees (id),
  bonus_paise      BIGINT NOT NULL DEFAULT 0 CHECK (bonus_paise >= 0),
  cut_paise        BIGINT NOT NULL DEFAULT 0 CHECK (cut_paise >= 0),   -- salary cut by hand, e.g. for absence
  deduction_paise  BIGINT NOT NULL DEFAULT 0 CHECK (deduction_paise >= 0),
  tds_paise        BIGINT CHECK (tds_paise >= 0),
  recovery_paise   BIGINT CHECK (recovery_paise >= 0),
  note             TEXT,
  PRIMARY KEY (month, employee_id)
);

-- A finalised month. Its lines are a fixed copy: later changes to an employee never alter them.
CREATE TABLE payroll_runs (
  month        DATE PRIMARY KEY,
  finalised_by INTEGER NOT NULL REFERENCES users (id),
  finalised_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payroll_lines (
  id              SERIAL PRIMARY KEY,
  month           DATE NOT NULL REFERENCES payroll_runs (month),
  employee_id     INTEGER NOT NULL REFERENCES employees (id),
  employee_name   TEXT NOT NULL,
  designation     TEXT,
  pan             TEXT,
  days_in_month   INTEGER NOT NULL,
  paid_days       NUMERIC(4, 1) NOT NULL,
  unpaid_days     NUMERIC(4, 1) NOT NULL,
  leave_days      INTEGER NOT NULL,
  basic_paise     BIGINT NOT NULL,
  hra_paise       BIGINT NOT NULL,
  other_paise     BIGINT NOT NULL,
  bonus_paise     BIGINT NOT NULL,
  cut_paise       BIGINT NOT NULL,
  gross_paise     BIGINT NOT NULL,
  pt_paise        BIGINT NOT NULL,
  tds_paise       BIGINT NOT NULL,
  recovery_paise  BIGINT NOT NULL,
  deduction_paise BIGINT NOT NULL,
  net_paise       BIGINT NOT NULL CHECK (net_paise >= 0),
  note            TEXT,
  paid_on         DATE,
  paid_method     TEXT,
  paid_reference  TEXT,
  UNIQUE (month, employee_id),
  CHECK (gross_paise = basic_paise + hra_paise + other_paise + bonus_paise - cut_paise),
  CHECK (net_paise = gross_paise - pt_paise - tds_paise - recovery_paise - deduction_paise)
);

CREATE TABLE partners (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  pan        TEXT NOT NULL,
  email      TEXT,
  -- Only a working partner's remuneration can be allowed as the firm's expense.
  is_working BOOLEAN NOT NULL DEFAULT TRUE,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Remuneration, bonus, commission and interest credited to a partner. Share of profit and drawings do not belong here.
CREATE TABLE partner_entries (
  id           SERIAL PRIMARY KEY,
  partner_id   INTEGER NOT NULL REFERENCES partners (id),
  entry_date   DATE NOT NULL,          -- date of credit or payment, whichever is earlier
  kind         TEXT NOT NULL CHECK (kind IN ('remuneration', 'bonus', 'commission', 'interest')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  tds_paise    BIGINT NOT NULL CHECK (tds_paise >= 0),
  narration    TEXT,
  paid_on      DATE,
  paid_method  TEXT,
  paid_reference TEXT,
  voided_at    TIMESTAMPTZ,
  void_reason  TEXT,
  created_by   INTEGER NOT NULL REFERENCES users (id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (tds_paise <= amount_paise)
);
CREATE INDEX idx_partner_entries ON partner_entries (partner_id, entry_date, id);

-- Who finalised, reopened, paid or changed what, and when.
CREATE TABLE payroll_events (
  id         SERIAL PRIMARY KEY,
  summary    TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Profession tax, Gujarat: Rs 200 a month when the month's gross is above Rs 12,000 (editable, in case the rate changes).
INSERT INTO settings (key, value) VALUES
  ('pt_above_paise', '1200000'),
  ('pt_amount_paise', '20000'),
  ('payroll_cut_absence', 'false')
ON CONFLICT (key) DO NOTHING;
