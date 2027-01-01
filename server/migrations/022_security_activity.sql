-- v0.6: the signature printed on documents, and the log of who did what.
-- (The password for backups needs no table: only its salt and public key are kept, in settings.)

-- The signature image, encrypted with a key that is kept on this PC outside the database. A copy of the database alone,
-- such as a backup, does not give it away.
CREATE TABLE org_signature (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  data       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row for each change made. The software has no function that alters or removes a row.
CREATE TABLE activity (
  id      SERIAL PRIMARY KEY,
  at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id INTEGER REFERENCES users (id),
  who     TEXT NOT NULL,
  what    TEXT NOT NULL,
  detail  TEXT
);
CREATE INDEX idx_activity_at ON activity (at DESC);
