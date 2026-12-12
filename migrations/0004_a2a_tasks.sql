-- A2A tasks (src/a2a.ts): only fresh calls become tasks, since they take a minute
-- or two; everything else is answered at once. Kept so GetTask can read a task
-- whose caller asked not to wait (returnImmediately). Pruned after a week.
CREATE TABLE a2a_tasks (
  id TEXT PRIMARY KEY,
  context_id TEXT NOT NULL,
  skill TEXT NOT NULL,
  state TEXT NOT NULL,          -- working, completed, failed or rejected
  result TEXT,                  -- the skill's JSON answer, once there is one
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX a2a_tasks_created ON a2a_tasks (created);
