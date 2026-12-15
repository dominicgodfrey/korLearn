-- Visual references for a chapter (letter charts, maps, family trees, tables),
-- stored as the JSON array from the lesson file. Read whole, never queried into.
ALTER TABLE chapters ADD COLUMN figures TEXT NOT NULL DEFAULT '[]';
