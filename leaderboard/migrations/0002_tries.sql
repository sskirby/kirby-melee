-- How often a check has taken the run (tools/leaderboard.ts). Still unchecked after one, its replay or the whole check broke down.
ALTER TABLE runs ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
