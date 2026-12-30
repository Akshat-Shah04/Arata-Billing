-- v0.5: a financial year on every kind of billing line.
-- Amounts paid on a client's behalf: the year is now asked for and printed, and can be left blank. Until now the bill's year
-- was stored without being shown, so it is cleared on old lines: a bill already sent must print exactly as before.
ALTER TABLE bill_items ALTER COLUMN fy_start DROP NOT NULL;
UPDATE bill_items SET fy_start = NULL WHERE kind = 'reimbursement';
-- Credit notes: each line can carry a year. Old lines have none.
ALTER TABLE credit_note_items ADD COLUMN fy_start INTEGER CHECK (fy_start BETWEEN 1900 AND 9998);
