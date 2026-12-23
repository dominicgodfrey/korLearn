package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

func open(t *testing.T) *DB {
	t.Helper()
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

// lesson builds a minimal valid lesson with the given vocab words.
func lesson(position int, words ...string) seed.Lesson {
	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion,
		Book:          "Fixture Book",
		LessonNo:      position,
		Position:      position,
		Title:         "Fixture",
		Intro:         "Fixture intro.",
	}
	for _, w := range words {
		l.Vocab = append(l.Vocab, seed.Vocab{Korean: w, English: []string{w}, POS: "noun"})
	}
	return l
}

func TestMigrateIsIdempotent(t *testing.T) {
	db := open(t)

	count := func() int {
		var n int
		if err := db.QueryRow(`SELECT count(*) FROM schema_migrations`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// The count itself is not asserted: a fixed number here would have to be
	// bumped by every migration, which makes it a chore rather than a check.
	// What matters is that running migrate again applies nothing.
	before := count()
	if before == 0 {
		t.Fatal("no migrations applied on open")
	}
	if err := db.migrate(); err != nil {
		t.Fatalf("second migrate: %v", err)
	}
	if after := count(); after != before {
		t.Errorf("second migrate applied %d more migrations", after-before)
	}
}

func TestLoadLessons(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	l := lesson(1, "하나", "둘")
	l.GrammarPoints = []seed.GrammarPoint{{
		ID: "fx", Title: "Fixture point",
		Example: seed.Example{Korean: "하나예요.", English: "It is one."},
	}}
	l.Exercises = []seed.Exercise{{Kind: seed.KindFillBlank, GrammarPoint: "fx", Prompt: "___", Answer: []string{"a"}}}
	l.Passages = []seed.Passage{{Korean: "text", Questions: []seed.PassageQuestion{{Q: "q", Reference: "r"}}}}

	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatalf("LoadLessons: %v", err)
	}

	var vocabCount int
	if err := db.QueryRow(`SELECT count(*) FROM vocab WHERE retired_at IS NULL`).Scan(&vocabCount); err != nil {
		t.Fatal(err)
	}
	if vocabCount != 2 {
		t.Errorf("vocab count = %d, want 2", vocabCount)
	}

	// The exercise must resolve its authored slug to a real grammar_points row.
	var pointID, wantID int64
	if err := db.QueryRow(`SELECT grammar_point_id FROM exercises`).Scan(&pointID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT id FROM grammar_points WHERE slug = 'fx'`).Scan(&wantID); err != nil {
		t.Fatal(err)
	}
	if pointID != wantID {
		t.Errorf("exercise grammar_point_id = %d, want %d", pointID, wantID)
	}

	// Schema v2 content: the chapter page reads intro, the grammar module reads
	// the example. Both are written by the same load and easy to forget.
	var intro, exKO, exEN string
	if err := db.QueryRow(`SELECT intro FROM chapters`).Scan(&intro); err != nil {
		t.Fatal(err)
	}
	if intro != "Fixture intro." {
		t.Errorf("intro = %q, want the seeded text", intro)
	}
	if err := db.QueryRow(
		`SELECT example_korean, example_english FROM grammar_points WHERE slug = 'fx'`,
	).Scan(&exKO, &exEN); err != nil {
		t.Fatal(err)
	}
	if exKO != "하나예요." || exEN != "It is one." {
		t.Errorf("example = %q / %q, want the seeded pair", exKO, exEN)
	}
}

// The property the whole append-only history depends on: reloading content must
// update rows in place, never reinsert them under new ids.
func TestReloadPreservesRowIDs(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	if err := db.LoadLessons(ctx, []seed.Lesson{lesson(1, "하나")}); err != nil {
		t.Fatal(err)
	}
	var before int64
	if err := db.QueryRow(`SELECT id FROM vocab WHERE korean = '하나'`).Scan(&before); err != nil {
		t.Fatal(err)
	}

	// Same word, edited gloss, plus a new sibling.
	edited := lesson(1, "하나", "둘")
	edited.Vocab[0].English = []string{"one (native Korean)"}
	if err := db.LoadLessons(ctx, []seed.Lesson{edited}); err != nil {
		t.Fatal(err)
	}

	var after int64
	var english string
	if err := db.QueryRow(`SELECT id, english_json FROM vocab WHERE korean = '하나'`).Scan(&after, &english); err != nil {
		t.Fatal(err)
	}
	if after != before {
		t.Errorf("vocab id changed on reload: %d -> %d", before, after)
	}
	if english != `["one (native Korean)"]` {
		t.Errorf("english_json = %s, want the edited gloss", english)
	}
}

// What a sentence means may be added to a lesson already practiced. The
// exercise stays the one that was answered.
func TestExerciseEnglishIsAddedInPlace(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	load := func(english string) ExerciseItem {
		t.Helper()
		l := lesson(1)
		l.Exercises = []seed.Exercise{{
			Kind: seed.KindFillBlank, Prompt: "저는 유키___.", Answer: []string{"예요"}, English: english,
		}}
		if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
			t.Fatal(err)
		}
		var chapter int64
		if err := db.QueryRow(`SELECT id FROM chapters`).Scan(&chapter); err != nil {
			t.Fatal(err)
		}
		items, err := db.ChapterExercises(ctx, chapter)
		if err != nil {
			t.Fatal(err)
		}
		if len(items) != 1 {
			t.Fatalf("%d live exercises, want 1", len(items))
		}
		return items[0]
	}

	before, after := load(""), load("I'm Yuki.")
	if before.English != "" || after.English != "I'm Yuki." {
		t.Errorf("english = %q then %q, want none and then the sentence", before.English, after.English)
	}
	if after.ID != before.ID {
		t.Errorf("exercise id changed: %d -> %d", before.ID, after.ID)
	}
	var rows int
	if err := db.QueryRow(`SELECT count(*) FROM exercises`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 1 {
		t.Errorf("%d exercise rows, want 1", rows)
	}
}

// Content deleted from a seed file must stop appearing in study without taking
// its attempt history with it.
func TestRemovedContentIsRetiredNotDeleted(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	if err := db.LoadLessons(ctx, []seed.Lesson{lesson(1, "하나", "둘")}); err != nil {
		t.Fatal(err)
	}
	var vocabID int64
	if err := db.QueryRow(`SELECT id FROM vocab WHERE korean = '둘'`).Scan(&vocabID); err != nil {
		t.Fatal(err)
	}

	res, err := db.Exec(`INSERT INTO sessions (mode) VALUES ('vocab_flip')`)
	if err != nil {
		t.Fatal(err)
	}
	sessionID, _ := res.LastInsertId()
	if _, err := db.Exec(`
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct)
		VALUES (?, 'vocab', ?, 'typed', 1, 1)`, sessionID, vocabID); err != nil {
		t.Fatal(err)
	}

	// 둘 is dropped from the lesson.
	if err := db.LoadLessons(ctx, []seed.Lesson{lesson(1, "하나")}); err != nil {
		t.Fatal(err)
	}

	var retired *string
	if err := db.QueryRow(`SELECT retired_at FROM vocab WHERE id = ?`, vocabID).Scan(&retired); err != nil {
		t.Fatalf("row was deleted, want retired: %v", err)
	}
	if retired == nil {
		t.Error("retired_at is NULL, want a timestamp")
	}

	var attempts int
	if err := db.QueryRow(`SELECT count(*) FROM attempts WHERE item_id = ?`, vocabID).Scan(&attempts); err != nil {
		t.Fatal(err)
	}
	if attempts != 1 {
		t.Errorf("attempts for retired vocab = %d, want 1", attempts)
	}

	// And restoring the word revives the original row rather than making a new one.
	if err := db.LoadLessons(ctx, []seed.Lesson{lesson(1, "하나", "둘")}); err != nil {
		t.Fatal(err)
	}
	var revivedID int64
	if err := db.QueryRow(`SELECT id FROM vocab WHERE korean = '둘' AND retired_at IS NULL`).Scan(&revivedID); err != nil {
		t.Fatal(err)
	}
	if revivedID != vocabID {
		t.Errorf("revived id = %d, want %d", revivedID, vocabID)
	}
}

// fullLesson is lesson() with one of every kind of child row, so a test can
// check all of them at once.
func fullLesson(position int, words ...string) seed.Lesson {
	l := lesson(position, words...)
	l.GrammarPoints = []seed.GrammarPoint{{ID: "gp", Title: "Point", Example: seed.Example{Korean: "예문", English: "example"}}}
	l.Exercises = []seed.Exercise{{Kind: seed.KindFillBlank, GrammarPoint: "gp", Prompt: "___", Answer: []string{"a"}}}
	l.Passages = []seed.Passage{{
		Korean:    "지문이에요.",
		Questions: []seed.PassageQuestion{{Q: "질문이에요?", Reference: "네."}},
	}}
	return l
}

// Deleting a whole lesson file retires its chapter, and must retire everything
// in it too. Leaving the children live under a retired chapter means any query
// that does not join on chapters keeps serving a lesson that no longer exists.
// Restoring the file must bring back the same rows, ids and all, so attempt
// history reattaches.
func TestDeletedLessonRetiresItsContent(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	if err := db.LoadLessons(ctx, []seed.Lesson{fullLesson(1, "하나"), fullLesson(2, "둘")}); err != nil {
		t.Fatal(err)
	}

	// Each child table, the column that ties it to lesson 2's chapter, and
	// the ids it had before the deletion.
	children := []struct{ table, chapterOf string }{
		{"vocab", "chapter_id"},
		{"grammar_points", "chapter_id"},
		{"exercises", "chapter_id"},
		{"passages", "chapter_id"},
		{"passage_questions", "(SELECT chapter_id FROM passages p WHERE p.id = passage_id)"},
	}
	var chapter2 int64
	if err := db.QueryRow(`SELECT id FROM chapters WHERE position = 2`).Scan(&chapter2); err != nil {
		t.Fatal(err)
	}
	ids := func(table, chapterOf, where string) []int64 {
		t.Helper()
		rows, err := db.Query(`SELECT id FROM `+table+` WHERE `+chapterOf+` = ? AND `+where+` ORDER BY id`, chapter2)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []int64
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				t.Fatal(err)
			}
			out = append(out, id)
		}
		return out
	}
	before := map[string][]int64{}
	for _, c := range children {
		before[c.table] = ids(c.table, c.chapterOf, "retired_at IS NULL")
		if len(before[c.table]) == 0 {
			t.Fatalf("fixture has no %s rows for lesson 2", c.table)
		}
	}

	// Lesson 2's file is deleted.
	if err := db.LoadLessons(ctx, []seed.Lesson{fullLesson(1, "하나")}); err != nil {
		t.Fatal(err)
	}
	for _, c := range children {
		if live := ids(c.table, c.chapterOf, "retired_at IS NULL"); len(live) != 0 {
			t.Errorf("%s: %d rows still live under a retired chapter", c.table, len(live))
		}
	}
	// Lesson 1 is untouched.
	var live1 int
	if err := db.QueryRow(`SELECT count(*) FROM vocab WHERE korean = '하나' AND retired_at IS NULL`).Scan(&live1); err != nil {
		t.Fatal(err)
	}
	if live1 != 1 {
		t.Errorf("lesson 1 vocab live = %d, want 1", live1)
	}

	// The file comes back.
	if err := db.LoadLessons(ctx, []seed.Lesson{fullLesson(1, "하나"), fullLesson(2, "둘")}); err != nil {
		t.Fatal(err)
	}
	for _, c := range children {
		got := ids(c.table, c.chapterOf, "retired_at IS NULL")
		if len(got) != len(before[c.table]) {
			t.Errorf("%s: %d rows live after restore, want %d", c.table, len(got), len(before[c.table]))
			continue
		}
		for i := range got {
			if got[i] != before[c.table][i] {
				t.Errorf("%s: revived id %d, want the original %d", c.table, got[i], before[c.table][i])
			}
		}
	}
}

// Inserting a lesson mid-curriculum shifts every position after it. Positions
// are globally unique, so the reload must not collide partway through.
func TestReorderingPositions(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	a, b := lesson(1, "가"), lesson(2, "나")
	if err := db.LoadLessons(ctx, []seed.Lesson{a, b}); err != nil {
		t.Fatal(err)
	}

	// A new lesson takes position 1; the other two shift up.
	a.Position, b.Position = 2, 3
	c := lesson(1, "다")
	c.LessonNo = 3
	if err := db.LoadLessons(ctx, []seed.Lesson{c, a, b}); err != nil {
		t.Fatalf("reload after reordering: %v", err)
	}

	var pos int
	if err := db.QueryRow(`SELECT position FROM chapters WHERE lesson_no = 1`).Scan(&pos); err != nil {
		t.Fatal(err)
	}
	if pos != 2 {
		t.Errorf("lesson 1 position = %d, want 2", pos)
	}
}

// deadline_at is user data set in the UI, not content. A reload must not wipe it.
func TestReloadPreservesDeadline(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	if err := db.LoadLessons(ctx, []seed.Lesson{lesson(1, "가")}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE chapters SET deadline_at = '2026-09-01T00:00:00.000Z'`); err != nil {
		t.Fatal(err)
	}
	if err := db.LoadLessons(ctx, []seed.Lesson{lesson(1, "가", "나")}); err != nil {
		t.Fatal(err)
	}

	var deadline *string
	if err := db.QueryRow(`SELECT deadline_at FROM chapters`).Scan(&deadline); err != nil {
		t.Fatal(err)
	}
	if deadline == nil || *deadline != "2026-09-01T00:00:00.000Z" {
		t.Errorf("deadline_at = %v, want it preserved", deadline)
	}
}

// Passage questions need rows of their own, or scoring — which groups attempts
// by (item_type, item_id) — collapses every question in a passage into one.
func TestPassageQuestionsGetTheirOwnRows(t *testing.T) {
	db := open(t)
	ctx := context.Background()

	l := lesson(1, "하나")
	l.Passages = []seed.Passage{{
		Korean: "text",
		Questions: []seed.PassageQuestion{
			{Q: "q1", Reference: "r1", GrammarPoints: []string{"fx"}},
			{Q: "q2", Reference: "r2"},
		},
	}}
	l.GrammarPoints = []seed.GrammarPoint{{
		ID: "fx", Title: "T", Example: seed.Example{Korean: "k", English: "e"},
	}}
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}

	passages, err := db.ChapterPassages(ctx, 1)
	if err != nil {
		t.Fatalf("ChapterPassages: %v", err)
	}
	if len(passages) != 1 || len(passages[0].Questions) != 2 {
		t.Fatalf("passages = %+v, want one passage with two questions", passages)
	}
	q1, q2 := passages[0].Questions[0], passages[0].Questions[1]
	if q1.ID == q2.ID {
		t.Error("both questions share an id; scoring would count them as one item")
	}
	if q1.Q != "q1" || q2.Q != "q2" {
		t.Errorf("questions out of authored order: %q then %q", q1.Q, q2.Q)
	}
	if len(q1.GrammarPoints) != 1 || q1.GrammarPoints[0] != "fx" {
		t.Errorf("q1 grammar points = %v, want [fx]", q1.GrammarPoints)
	}

	// An attempt must be able to reference a question, which is what the whole
	// table is for.
	sessionID, err := db.CreateSession(ctx, ptr(int64(1)), ModeComprehension)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range passages[0].Questions {
		if _, err := db.RecordAttempt(ctx, Attempt{
			SessionID: sessionID, ItemType: ItemPassageQuestion, ItemID: q.ID,
			Stage: StageTyped, Correct: true, OriginalCorrect: true,
		}); err != nil {
			t.Fatalf("record attempt on question %d: %v", q.ID, err)
		}
	}
}

func ptr[T any](v T) *T { return &v }

// A word, prompt or passage added or reworded in the middle of a lesson gets a
// new row, and must still be taught where the file has it.
func TestContentKeepsFileOrderAcrossReloads(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	load := func(names ...string) {
		t.Helper()
		l := seed.Lesson{SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I"}
		for _, n := range names {
			l.Vocab = append(l.Vocab, seed.Vocab{Korean: n, English: []string{n}, POS: "noun"})
			l.GrammarPoints = append(l.GrammarPoints, seed.GrammarPoint{ID: n, Title: n, Example: seed.Example{Korean: n, English: n}})
			l.Exercises = append(l.Exercises, seed.Exercise{Kind: seed.KindFillBlank, Prompt: n, Answer: []string{n}})
			l.Passages = append(l.Passages, seed.Passage{Korean: n, Questions: []seed.PassageQuestion{{Q: n, Reference: n}}})
		}
		if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
			t.Fatal(err)
		}
	}
	load("가", "다")
	load("다", "나", "가")

	var got [4]string
	vocab, err := db.ChapterVocab(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range vocab {
		got[0] += v.Korean
	}
	points, err := db.ChapterGrammar(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range points {
		got[1] += p.Title
	}
	exercises, err := db.ChapterExercises(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range exercises {
		got[2] += e.Prompt
	}
	passages, err := db.ChapterPassages(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range passages {
		got[3] += p.Korean
	}
	for i, what := range []string{"vocab", "grammar", "exercises", "passages"} {
		if got[i] != "다나가" {
			t.Errorf("%s order = %s, want 다나가", what, got[i])
		}
	}
}

// Two copies started at the same moment both find a migration missing; only
// one may run it, and the other must wait rather than fail.
func TestOpeningTogetherMigratesOnce(t *testing.T) {
	for range 5 {
		path := filepath.Join(t.TempDir(), "korlearn.db")
		errs := make(chan error, 4)
		for range cap(errs) {
			go func() {
				db, err := Open(path)
				if err == nil {
					err = db.Close()
				}
				errs <- err
			}()
		}
		for range cap(errs) {
			if err := <-errs; err != nil {
				t.Error(err)
			}
		}
	}
}

// The rename of the books has to carry a lesson's history with it.
func TestBookRenameKeepsTheLesson(t *testing.T) {
	path := filepath.Join(t.TempDir(), "korlearn.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		DELETE FROM schema_migrations WHERE name LIKE '%007%';
		INSERT INTO chapters (id, book, lesson_no, position, title, intro) VALUES (77, 'Integrated Korean Beginner 1', 1, 11, 't', 'i')`); err != nil {
		t.Fatal(err)
	}
	db.Close()

	db, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	l, err := seed.Parse("old pack", []byte(`{"schemaVersion": 3, "book": "Integrated Korean Beginner 1", "lesson": 1, "position": 11,
		"title": "T", "intro": "I", "vocab": [{"korean": "가", "english": ["x"], "pos": "noun"}],
		"grammarPoints": [], "exercises": [], "passages": []}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := db.LoadLessons(context.Background(), []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	chapters, err := db.Chapters(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(chapters) != 1 || chapters[0].ID != 77 || chapters[0].Book != "Integrated Korean Beginning 1" {
		t.Errorf("chapters = %+v, want the same one under its new title", chapters)
	}
}

// How a word is said can be added to a lesson already studied, and taken out
// again, without it becoming another word.
func TestSayIsNoPartOfWhichWordItIs(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	load := func(change func(v *seed.Vocab)) VocabItem {
		t.Helper()
		l := lesson(1, "안녕하다")
		change(&l.Vocab[0])
		if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
			t.Fatal(err)
		}
		words, err := db.ChapterVocab(ctx, 1)
		if err != nil || len(words) != 1 {
			t.Fatalf("words = %+v, %v", words, err)
		}
		return words[0]
	}
	plain := load(func(*seed.Vocab) {})
	if plain.Say != nil || plain.NotAlone {
		t.Errorf("with neither given: %+v", plain)
	}
	want := seed.Say{Korean: "안녕하세요.", English: "Hello."}
	said := load(func(v *seed.Vocab) { v.Say = &want })
	if said.ID != plain.ID || said.Say == nil || *said.Say != want {
		t.Errorf("with a say: %+v, want id %d", said, plain.ID)
	}
	if got := load(func(v *seed.Vocab) { v.NotAlone = true }); got.ID != plain.ID || got.Say != nil || !got.NotAlone {
		t.Errorf("with notAlone: %+v", got)
	}
}
