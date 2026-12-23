-- The balance version of the release the run was flown on (tools/balance.ts). NULL if it couldn't be told.
ALTER TABLE runs ADD COLUMN balance INTEGER;
CREATE INDEX runs_shown_by_balance ON runs (status, season, balance, points DESC, id);
