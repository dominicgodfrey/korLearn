-- The books are called Beginning 1 and 2, not Beginner. A chapter is found by
-- its book and lesson number, so the stored name is changed along with the
-- files, or the lesson would start over as a new one without its history.
UPDATE OR IGNORE chapters
SET book = replace(book, 'Integrated Korean Beginner ', 'Integrated Korean Beginning ')
WHERE book LIKE 'Integrated Korean Beginner %';
