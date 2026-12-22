-- What a score means, in one place. Every accuracy figure in the app reads one
-- of these two views, so no query can hold its own idea of a "first try".
--
-- The unit is one step: a stage of an item within a session. Learn vocabulary
-- asks each word by multiple choice and then typed. Taking only the first
-- attempt at the word scored the picking and threw the typing away, so someone
-- who misspelled every word still read 100%. Repeats of a step after its first
-- try are practice and change nothing.

-- Finds the earliest try at a step without grouping the whole table, and covers
-- what the plain session index was for.
CREATE INDEX idx_attempts_step ON attempts(session_id, item_type, item_id, stage);
DROP INDEX idx_attempts_session;

-- The first try at each step.
CREATE VIEW first_tries AS
SELECT a.*
FROM attempts a
WHERE NOT EXISTS (
    SELECT 1 FROM attempts b
    WHERE b.session_id = a.session_id
      AND b.item_type  = a.item_type
      AND b.item_id    = a.item_id
      AND b.stage      = a.stage
      AND b.id         < a.id
);

-- How each item went in each session: the mean of its first tries, so every
-- step it reached counts the same. A session's score is the mean of result.
--
-- It reads correct rather than original_correct: a manual override is the
-- user's final say, and original_correct remains for auditing how often it is
-- used.
CREATE VIEW item_results AS
SELECT session_id, item_type, item_id,
       COUNT(*)     AS tries,
       SUM(correct) AS correct,
       AVG(correct) AS result,
       MAX(id)      AS last_id
FROM first_tries
GROUP BY session_id, item_type, item_id;

-- Scores already stored were computed the old way. attempts has kept every
-- answer, so they are worked out again and averages stay comparable. An open
-- session has no score yet, and one with no answers keeps its NULL.
UPDATE sessions
SET score = (SELECT AVG(result) FROM item_results r WHERE r.session_id = sessions.id)
WHERE ended_at IS NOT NULL;
