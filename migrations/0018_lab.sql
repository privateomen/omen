CREATE TABLE IF NOT EXISTS lab_runs (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  version INTEGER NOT NULL,
  revision TEXT NOT NULL,
  name TEXT NOT NULL,
  rules TEXT NOT NULL,
  started INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  visited INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('running','paused','archived')),
  windows TEXT NOT NULL,
  subscription TEXT,
  notified INTEGER,
  UNIQUE(owner, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_one_active ON lab_runs(owner) WHERE status != 'archived';
CREATE TABLE IF NOT EXISTS lab_decisions (
  run_id TEXT NOT NULL REFERENCES lab_runs(id) ON DELETE CASCADE,
  call_id INTEGER NOT NULL,
  released INTEGER NOT NULL,
  decided INTEGER NOT NULL,
  skip TEXT,
  PRIMARY KEY (run_id, call_id)
);
CREATE INDEX IF NOT EXISTS lab_opened ON lab_decisions(run_id, released) WHERE skip IS NULL;
