-- Other ways to write a word that are just as right as its headword: 예 for
-- 네, 일학년 for 1학년. JSON array of strings.
ALTER TABLE vocab ADD COLUMN accept_json TEXT NOT NULL DEFAULT '[]';
