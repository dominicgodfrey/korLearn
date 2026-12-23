-- What a fill-in-the-blank sentence means, shown once it has been answered.
-- Empty where the lesson does not say.
ALTER TABLE exercises ADD COLUMN english TEXT NOT NULL DEFAULT '';
