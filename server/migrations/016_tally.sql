-- v0.5: export to TallyPrime. The names of the ledgers to post to, exactly as they are in the Tally company.
-- An empty bank name means: use the bank name from Settings.
INSERT INTO settings (key, value) VALUES
  ('tally_fees', 'Professional Fees'),
  ('tally_cash', 'Cash'),
  ('tally_bank', ''),
  ('tally_other', 'Suspense A/c'),
  ('tally_discount', 'Discount Allowed'),
  ('tally_reimbursement', 'Expenses Recoverable from Clients'),
  ('tally_cgst', 'Output CGST'),
  ('tally_sgst', 'Output SGST'),
  ('tally_igst', 'Output IGST'),
  ('tally_salary', 'Salary'),
  ('tally_salary_payable', 'Salary Payable'),
  ('tally_advance', 'Salary Advance'),
  ('tally_pt', 'Professional Tax Payable'),
  ('tally_tds_salary', 'TDS on Salary Payable'),
  ('tally_deductions', 'Salary Deductions Payable'),
  ('tally_remuneration', 'Remuneration to Partners'),
  ('tally_partner_interest', 'Interest to Partners'),
  ('tally_tds_partner', 'TDS on Partners Payable')
ON CONFLICT (key) DO NOTHING;
