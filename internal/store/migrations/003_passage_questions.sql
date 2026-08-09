-- Passage questions had no rows of their own: an attempt on one recorded the
-- passage's id instead. Scoring groups attempts by (item_type, item_id), so a
-- three-question passage collapsed into a single item and only the first
-- answer ever counted toward the score. Weakness ranking had the same problem
-- in reverse — it could say "you struggle with passage 2" but never which
-- question.
--
-- Existing attempts are not migrated because there are none: the comprehension
-- module is being built in the same change that adds this table, so no answer
-- has ever been recorded against a passage.

CREATE TABLE passage_questions (
    id         INTEGER PRIMARY KEY,
    passage_id INTEGER NOT NULL REFERENCES passages(id),
    -- Position within the passage. This is the question's identity, so that
    -- rewording one keeps its history the way editing any other content does.
    idx        INTEGER NOT NULL,
    q          TEXT    NOT NULL,
    reference  TEXT    NOT NULL,
    -- Slugs of the grammar points the question is written to elicit.
    grammar_points_json TEXT NOT NULL DEFAULT '[]',
    retired_at TEXT,
    UNIQUE (passage_id, idx)
);

CREATE INDEX idx_passage_questions_passage ON passage_questions(passage_id);

-- passages.questions_json is what these rows replace. Leaving it in place would
-- be two sources of truth for the same content, and the one nothing reads is
-- the one that silently goes stale.
ALTER TABLE passages DROP COLUMN questions_json;
