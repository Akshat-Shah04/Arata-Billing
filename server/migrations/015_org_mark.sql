-- v0.5: the firm's small mark (a square symbol). Shown in the menu, on the login page and the browser tab, and as the
-- faint watermark of the "letterhead" bill style. At most one row, like org_logo.
CREATE TABLE org_mark (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  content_type TEXT NOT NULL,
  data         BYTEA NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
