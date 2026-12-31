-- v1.1: legal due dates, and the days they are moved to when the government extends one.
CREATE TABLE deadlines (
  id           SERIAL PRIMARY KEY,
  area         TEXT NOT NULL,
  name         TEXT NOT NULL,
  who          TEXT,
  every_months INTEGER NOT NULL CHECK (every_months IN (1, 3, 6, 12)),
  -- The calendar month in which a period starts: 4 for a financial year and its quarters.
  start_month  INTEGER NOT NULL DEFAULT 4 CHECK (start_month BETWEEN 1 AND 12),
  due_day      INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  -- Months after the period's last month.
  due_after    INTEGER NOT NULL CHECK (due_after BETWEEN 0 AND 12),
  -- A period that starts in this month has its own rule: {"3": [30, 1]} is day 30, one month after.
  special      JSONB NOT NULL DEFAULT '{}',
  -- Periods that start in these months have no such date.
  skip         INTEGER[] NOT NULL DEFAULT '{}',
  checked_on   DATE NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE deadline_dates (
  deadline_id INTEGER NOT NULL REFERENCES deadlines (id),
  period      DATE NOT NULL,
  due_on      DATE NOT NULL,
  note        TEXT,
  who         TEXT NOT NULL,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (deadline_id, period)
);
ALTER TABLE regular_work ADD COLUMN deadline_id INTEGER REFERENCES deadlines (id);

-- Looked up on 31 December 2026. Quarterly GSTR-3B is the 22nd in Gujarat and the other states of the first group, the 24th in the rest.
INSERT INTO deadlines (area, name, who, every_months, due_day, due_after, special, skip, checked_on) VALUES
  ('GST', 'GSTR-1 (monthly)', 'Not under QRMP', 1, 11, 1, '{}', '{}', '2026-12-31'),
  ('GST', 'GSTR-3B (monthly)', 'Not under QRMP', 1, 20, 1, '{}', '{}', '2026-12-31'),
  ('GST', 'IFF (optional)', 'QRMP, first two months of a quarter', 1, 13, 1, '{}', '{3,6,9,12}', '2026-12-31'),
  ('GST', 'PMT-06 tax payment', 'QRMP, first two months of a quarter', 1, 25, 1, '{}', '{3,6,9,12}', '2026-12-31'),
  ('GST', 'GSTR-1 (quarterly)', 'QRMP', 3, 13, 1, '{}', '{}', '2026-12-31'),
  ('GST', 'GSTR-3B (quarterly)', 'QRMP, in Gujarat. Some other states: the 24th', 3, 22, 1, '{}', '{}', '2026-12-31'),
  ('GST', 'CMP-08', 'Composition scheme', 3, 18, 1, '{}', '{}', '2026-12-31'),
  ('GST', 'GSTR-4 annual return', 'Composition scheme', 12, 30, 3, '{}', '{}', '2026-12-31'),
  ('GST', 'GSTR-9 and GSTR-9C', 'GSTR-9 above Rs 2 crore turnover, GSTR-9C above Rs 5 crore', 12, 31, 9, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Advance tax', 'By the 15th of June, September, December and March', 3, 15, 0, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Income tax return, no business income', 'Salary, house property, capital gains', 12, 31, 4, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Income tax return, business without audit', 'Business or profession, and partners of a firm without audit', 12, 31, 5, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Tax audit report', 'One month before the return. Form 26 from tax year 2026-27', 12, 30, 6, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Income tax return, audit cases and companies', 'Also partners of an audited firm', 12, 31, 7, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Belated return, last day', 'Returns not filed in time', 12, 31, 9, '{}', '{}', '2026-12-31'),
  ('Income tax', 'Revised return, last day', 'With a fee after 31 December', 12, 31, 12, '{}', '{}', '2026-12-31'),
  ('TDS', 'TDS payment', 'Tax deducted in March: by 30 April', 1, 7, 1, '{"3": [30, 1]}', '{}', '2026-12-31'),
  ('TDS', 'TDS quarterly statement', 'Forms 138, 140 and 144, earlier 24Q, 26Q and 27Q', 3, 31, 1, '{"1": [31, 2]}', '{}', '2026-12-31'),
  ('TDS', 'TDS certificate, other than salary', 'Form 131, earlier Form 16A', 3, 15, 2, '{"1": [15, 3]}', '{}', '2026-12-31'),
  ('PF and ESI', 'PF and ESI payment', 'Employers covered by them', 1, 15, 1, '{}', '{}', '2026-12-31'),
  ('LLP', 'LLP Form 11, annual return', 'Every LLP', 12, 30, 2, '{}', '{}', '2026-12-31'),
  ('LLP', 'LLP Form 8, accounts and solvency', 'Every LLP', 12, 30, 7, '{}', '{}', '2026-12-31');
