-- When a check last said what became of the run (milliseconds since 1970). NULL if none has, or that was before this column.
ALTER TABLE runs ADD COLUMN checked_at INTEGER;
