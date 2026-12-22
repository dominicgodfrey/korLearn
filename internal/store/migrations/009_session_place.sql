-- What a run left part way needs to be picked up again. The place itself has
-- been in sessions.snapshot_json since 001.

-- The skill a practice session was started for, so each skill's practice keeps
-- its own place. NULL for practice of whatever is weakest, and for chapter
-- modules. The slug rather than a row id: it only has to match what the
-- practice page is opened with, and a retired skill must not break old rows.
ALTER TABLE sessions ADD COLUMN skill TEXT;

-- The client's own name for an answer. One whose reply was lost is sent again,
-- and this is how the second copy is told from a second try at the item.
-- NULLs are distinct in a unique index, so rows from before it are unaffected.
ALTER TABLE attempts ADD COLUMN client_key TEXT;
CREATE UNIQUE INDEX idx_attempts_client_key ON attempts(session_id, client_key);
