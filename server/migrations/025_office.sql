-- v1.1: office management, client management and the quick status check.

-- ---- People ---------------------------------------------------------------
-- Who can be given clients and work. An employee is on this list by itself, and the name is read from the employee, so it is
-- kept in one place. Others (a partner, an article) are added by name.
CREATE TABLE office_people (
  id          SERIAL PRIMARY KEY,
  name        TEXT,
  employee_id INTEGER UNIQUE REFERENCES employees (id),
  -- Who knows this person's clients and answers for them on a day away.
  cover_id    INTEGER REFERENCES office_people (id),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (name IS NOT NULL OR employee_id IS NOT NULL)
);
INSERT INTO office_people (employee_id) SELECT id FROM employees ORDER BY id;
CREATE FUNCTION add_office_person() RETURNS trigger AS $$
BEGIN
  INSERT INTO office_people (employee_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER employees_in_office AFTER INSERT ON employees FOR EACH ROW EXECUTE FUNCTION add_office_person();

-- ---- Clients --------------------------------------------------------------
ALTER TABLE clients ADD COLUMN person_id INTEGER REFERENCES office_people (id);
CREATE TABLE client_services (
  client_id  INTEGER NOT NULL REFERENCES clients (id),
  service_id INTEGER NOT NULL REFERENCES services (id),
  PRIMARY KEY (client_id, service_id)
);
-- Others who call for a client: a son, an accountant.
CREATE TABLE client_contacts (
  id          SERIAL PRIMARY KEY,
  client_id   INTEGER NOT NULL REFERENCES clients (id),
  name        TEXT NOT NULL,
  relation    TEXT,
  phone       TEXT,
  -- The client has agreed that tax and fee details may be told to this person.
  may_be_told BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_client_contacts_client ON client_contacts (client_id);

-- ---- Regular work ---------------------------------------------------------
-- Work that comes back by itself, such as a GST return every month. Made when its period has ended.
CREATE TABLE regular_work (
  id           SERIAL PRIMARY KEY,
  title        TEXT NOT NULL,
  every_months INTEGER NOT NULL CHECK (every_months IN (1, 3, 6, 12)),
  -- First day of the period for which work is made next.
  next_period  DATE NOT NULL,
  -- Due on this day, so many months after the period's last month.
  due_day      INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  due_after    INTEGER NOT NULL DEFAULT 1 CHECK (due_after BETWEEN 0 AND 12),
  docs         INTEGER[] NOT NULL DEFAULT '{}',
  no_bill      BOOLEAN NOT NULL DEFAULT FALSE,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_by   INTEGER NOT NULL REFERENCES users (id)
);
CREATE TABLE regular_work_clients (
  regular_id INTEGER NOT NULL REFERENCES regular_work (id) ON DELETE CASCADE,
  client_id  INTEGER NOT NULL REFERENCES clients (id),
  PRIMARY KEY (regular_id, client_id)
);

-- ---- Work -----------------------------------------------------------------
-- client: waiting for the client. dept: waiting for the department.
ALTER TABLE tasks DROP CONSTRAINT tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('todo', 'client', 'doing', 'dept', 'done'));
ALTER TABLE tasks
  -- NULL: whoever handles the client.
  ADD COLUMN person_id  INTEGER REFERENCES office_people (id),
  ADD COLUMN next_step  TEXT,
  ADD COLUMN next_on    DATE,
  ADD COLUMN ack_no     TEXT,
  ADD COLUMN touched_on DATE,
  -- The proof was seen in the weekly check.
  ADD COLUMN checked_on DATE,
  ADD COLUMN regular_id INTEGER REFERENCES regular_work (id),
  ADD COLUMN period     DATE;
UPDATE tasks SET touched_on = COALESCE(done_on, created_at::date);
ALTER TABLE tasks ALTER COLUMN touched_on SET NOT NULL;
-- The same period's work can never be made twice for a client.
CREATE UNIQUE INDEX idx_tasks_regular ON tasks (regular_id, client_id, period);
-- What was done on a piece of work, by whom and when. Rows are only added.
CREATE TABLE task_log (
  id      SERIAL PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  who     TEXT NOT NULL,
  what    TEXT NOT NULL
);
CREATE INDEX idx_task_log_task ON task_log (task_id);

-- ---- Notes to staff -------------------------------------------------------
CREATE TABLE office_notes (
  id         SERIAL PRIMARY KEY,
  text       TEXT NOT NULL,
  client_id  INTEGER REFERENCES clients (id),
  person_id  INTEGER REFERENCES office_people (id),
  due_on     DATE,
  made_by    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at    TIMESTAMPTZ,
  done_by    TEXT,
  answer     TEXT
);

-- A finding of the checks page that was looked at and is right, such as a firm and its proprietor with the same PAN.
CREATE TABLE checks_ok (
  key    TEXT PRIMARY KEY,
  who    TEXT NOT NULL,
  at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES ('desk_on', 'false') ON CONFLICT (key) DO NOTHING;
