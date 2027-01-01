-- v0.6: date of birth (the password of an emailed payslip), leave balances, office expenses, bank statement matching.

ALTER TABLE employees ADD COLUMN born_on DATE;

-- Paid leave allowed to an employee in a financial year. A year without a row follows the year before it.
CREATE TABLE leave_years (
  employee_id INTEGER NOT NULL REFERENCES employees (id),
  fy_start    INTEGER NOT NULL CHECK (fy_start BETWEEN 1990 AND 2200),
  quota_days  NUMERIC(5, 1) NOT NULL CHECK (quota_days >= 0),
  -- The most days that go forward to the next year.
  carry_days  NUMERIC(5, 1) NOT NULL DEFAULT 0 CHECK (carry_days >= 0),
  -- Days brought in from the year before. NULL: worked out.
  brought_days NUMERIC(5, 1),
  PRIMARY KEY (employee_id, fy_start)
);

CREATE TABLE expenses (
  id           SERIAL PRIMARY KEY,
  spent_on     DATE NOT NULL,
  category     TEXT NOT NULL,
  paid_to      TEXT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  method       TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'cheque', 'card', 'other')),
  reference    TEXT,
  notes        TEXT,
  created_by   INTEGER NOT NULL REFERENCES users (id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at    TIMESTAMPTZ,
  voided_by    INTEGER REFERENCES users (id),
  void_reason  TEXT
);
CREATE INDEX idx_expenses_date ON expenses (spent_on);

-- Lines of bank statements. line_key makes sure that a line imported twice is kept once.
CREATE TABLE bank_lines (
  id            SERIAL PRIMARY KEY,
  line_key      TEXT NOT NULL UNIQUE,
  on_date       DATE NOT NULL,
  narration     TEXT NOT NULL,
  reference     TEXT,
  credit_paise  BIGINT NOT NULL DEFAULT 0,
  debit_paise   BIGINT NOT NULL DEFAULT 0,
  balance_paise BIGINT,
  -- Marked as nothing to do with bills or expenses, with the reason.
  ignored       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((credit_paise > 0) <> (debit_paise > 0))
);
-- What a line was matched with. The record itself may later be voided; the line is then open again.
CREATE TABLE bank_links (
  line_id INTEGER NOT NULL REFERENCES bank_lines (id) ON DELETE CASCADE,
  kind    TEXT NOT NULL CHECK (kind IN ('payment', 'advance', 'expense', 'salary', 'salary_advance', 'partner')),
  ref_id  INTEGER NOT NULL,
  PRIMARY KEY (kind, ref_id)
);
CREATE INDEX idx_bank_links_line ON bank_links (line_id);
