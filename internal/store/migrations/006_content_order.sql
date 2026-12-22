-- Lessons are taught in the order their files are written. Row ids only happen
-- to match that on a new database: a word or prompt added or reworded later
-- gets the next id and would move to the end of its lesson. ord is rewritten
-- on every load, so the default only lasts until the first one.
ALTER TABLE vocab          ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;
ALTER TABLE grammar_points ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exercises      ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;
ALTER TABLE passages       ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;
