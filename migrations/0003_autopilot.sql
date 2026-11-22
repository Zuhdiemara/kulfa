-- Autopilot: the day's prepared tasks (stable ids, so re-running a stage adds nothing) and which stages ran.
CREATE TABLE tasks (sb TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  done_by TEXT, done_at TEXT, created_at TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE TABLE autopilot_runs (sb TEXT NOT NULL, day TEXT NOT NULL, stage TEXT NOT NULL, tasks INTEGER NOT NULL, ms INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sb, day, stage));
