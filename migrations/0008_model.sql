-- Which model made each call, read from Omen's Studio card when the call is
-- saved (worker.ts, save), so a model bake-off can be judged on its own calls.
-- Calls from before 8 Dec 2026 have none.
ALTER TABLE calls ADD COLUMN model TEXT;
