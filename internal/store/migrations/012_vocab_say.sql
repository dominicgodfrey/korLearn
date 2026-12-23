-- How an entry is really said, as {"korean","english"}: 안녕하세요. for 안녕하다.
-- Empty when the headword is said as it stands. And whether it is never said by
-- itself, like 씨. (011 belongs to a branch written alongside this.)
ALTER TABLE vocab ADD COLUMN say_json  TEXT    NOT NULL DEFAULT '';
ALTER TABLE vocab ADD COLUMN not_alone INTEGER NOT NULL DEFAULT 0;
