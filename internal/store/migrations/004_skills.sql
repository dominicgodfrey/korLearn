-- Skill map: what the curriculum teaches as a dependency graph, and which study
-- items exercise which skills. All three tables are content, derived from
-- skills.json and the lesson files on every startup.
--
-- skills keeps a natural key and retire-then-revive like the other content
-- tables, so a skill that is renamed in its title keeps its row. The two link
-- tables hold nothing a reload cannot recompute, and nothing references them,
-- so they are simply rebuilt.

CREATE TABLE skills (
    id         INTEGER PRIMARY KEY,
    -- The authored id ("i1l3-ge-doeda"), global across every skill map.
    slug       TEXT    NOT NULL UNIQUE,
    kind       TEXT    NOT NULL,
    title      TEXT    NOT NULL,
    summary    TEXT    NOT NULL DEFAULT '',
    source     TEXT    NOT NULL DEFAULT '',
    -- The lesson that first teaches it. NULL for skills that belong to none.
    chapter_id INTEGER REFERENCES chapters(id),
    -- Teaching order: the declaring file's order within a lesson.
    ord        INTEGER NOT NULL DEFAULT 0,
    retired_at TEXT
);

CREATE TABLE skill_requires (
    skill_id    INTEGER NOT NULL REFERENCES skills(id),
    requires_id INTEGER NOT NULL REFERENCES skills(id),
    PRIMARY KEY (skill_id, requires_id)
);

-- Polymorphic like attempts: item_type is 'vocab', 'exercise' or
-- 'passage_question'. rank 0 is the item's primary skill.
CREATE TABLE item_skills (
    item_type TEXT    NOT NULL,
    item_id   INTEGER NOT NULL,
    skill_id  INTEGER NOT NULL REFERENCES skills(id),
    rank      INTEGER NOT NULL,
    PRIMARY KEY (item_type, item_id, skill_id)
);

CREATE INDEX idx_item_skills_skill ON item_skills(skill_id);
