-- The daily gauntlet. What everyone flies on a day (DayRun, src/day.ts), and the runs that were flown on it: those have a
-- `day`, and their `seed` only tells one try from another.
CREATE TABLE days (day INTEGER PRIMARY KEY, seed INTEGER NOT NULL, ship TEXT NOT NULL, opponents TEXT NOT NULL);
ALTER TABLE runs ADD COLUMN day INTEGER;
CREATE INDEX runs_by_day ON runs (day, status) WHERE day IS NOT NULL;
-- Everyone flies the same run, so it is the keys that show that one was sent before. (An erased run has none.)
CREATE UNIQUE INDEX runs_once_a_day ON runs (day, keys) WHERE day IS NOT NULL AND keys != '';
