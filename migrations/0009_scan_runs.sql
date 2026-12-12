-- Every scan Omen runs, failed ones too, with the model it ran on and what it
-- cost (worker.ts, scan), so a model bake-off counts how often a model's scans
-- are usable and what a usable call costs, not only how its calls closed.
CREATE TABLE IF NOT EXISTS scan_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  model TEXT,
  ok INTEGER NOT NULL,      -- 1 when the scan saved at least one call
  code TEXT,                -- why not: Studio's note (model_402, no_action) or 'unreadable'
  calls INTEGER NOT NULL DEFAULT 0,
  spent REAL                -- USDG, from Studio's run; null when it did not say
);
CREATE INDEX IF NOT EXISTS scan_runs_model ON scan_runs (model, at);

-- DeepSeek's scans on 8 Dec 2026 before this table, from Omen's Studio runs.
INSERT INTO scan_runs (at, model, ok, code, calls, spent) VALUES
  (1796718618, 'deepseek-v4.1-flash', 0, 'model_402', 0, 0.01),
  (1796719500, 'deepseek-v4.1-flash', 1, NULL, 7, 0.097294),
  (1796733017, 'deepseek-v4.1-flash', 0, 'no_action', 0, 0.04276),
  (1796733900, 'deepseek-v4.1-flash', 0, 'unreadable', 0, 0.095855);
