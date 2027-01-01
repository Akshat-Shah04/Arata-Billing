-- v1.1: several computers on the office network. The main computer, where the software runs, always opens everything. Another
-- one opens nothing until the administrator has allowed it: for the staff desk only, or for billing as well.
ALTER TABLE attendance_devices
  ADD COLUMN may_bill BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN seen_at  TIMESTAMPTZ;

-- Computers that have asked to be connected. The code is shown on both screens, so that the right one is allowed.
CREATE TABLE computer_requests (
  id       SERIAL PRIMARY KEY,
  name     TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  code     TEXT NOT NULL,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Goes up with every change, so that two people who have the same work open can't overwrite each other unseen.
ALTER TABLE tasks ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
