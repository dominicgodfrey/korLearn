package store

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

// placed starts a session and answers one item in it, leaving a place.
func placed(t *testing.T, db *DB, chapterID, itemID int64, mode, snapshot string) int64 {
	t.Helper()
	ctx := context.Background()
	id, err := db.CreateSession(ctx, &chapterID, mode)
	if err != nil {
		t.Fatal(err)
	}
	a := attempt(id, itemID, StageFlip, true)
	a.Snapshot = json.RawMessage(snapshot)
	if _, err := db.RecordAttempt(ctx, a); err != nil {
		t.Fatal(err)
	}
	return id
}

func offered(t *testing.T, db *DB, chapterID int64) map[string]OpenRun {
	t.Helper()
	runs, err := db.OpenRuns(context.Background(), &chapterID, "")
	if err != nil {
		t.Fatal(err)
	}
	byMode := map[string]OpenRun{}
	for _, r := range runs {
		if _, dup := byMode[r.Mode]; dup {
			t.Errorf("%s is offered twice", r.Mode)
		}
		byMode[r.Mode] = r
	}
	return byMode
}

func TestOpenRunsOffersTheNewestOfEachMode(t *testing.T) {
	db := open(t)
	chapterID, ids := fixture(t, db, "하나")
	placed(t, db, chapterID, ids[0], ModeVocabFlip, `{"n":1}`)
	flip := placed(t, db, chapterID, ids[0], ModeVocabFlip, `{"n":2}`)
	learn := placed(t, db, chapterID, ids[0], ModeVocabLearn, `{"n":3}`)

	got := offered(t, db, chapterID)
	if len(got) != 2 || got[ModeVocabFlip].SessionID != flip || got[ModeVocabLearn].SessionID != learn {
		t.Fatalf("offered %+v, want sessions %d and %d", got, flip, learn)
	}
	if string(got[ModeVocabFlip].Snapshot) != `{"n":2}` {
		t.Errorf("snapshot = %s", got[ModeVocabFlip].Snapshot)
	}
}

// Finishing a run, or giving it up, must not bring back an older one that was
// left open before it.
func TestOpenRunsNeverGoesBackToAnOlderRun(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	chapterID, ids := fixture(t, db, "하나")
	for _, close := range []func(int64) error{
		func(id int64) error { _, err := db.EndSession(ctx, id); return err },
		func(id int64) error { return db.SaveSnapshot(ctx, id, " null ") },
	} {
		placed(t, db, chapterID, ids[0], ModeGrammar, `{"old":true}`)
		if err := close(placed(t, db, chapterID, ids[0], ModeGrammar, `{}`)); err != nil {
			t.Fatal(err)
		}
		if got := offered(t, db, chapterID); len(got) != 0 {
			t.Errorf("offered %+v", got)
		}
	}
}

func TestOpenRunsForgetsOldRuns(t *testing.T) {
	db := open(t)
	chapterID, ids := fixture(t, db, "하나")
	id := placed(t, db, chapterID, ids[0], ModeVocabFlip, `{}`)
	age := func(d time.Duration) {
		t.Helper()
		if _, err := db.Exec(`UPDATE attempts SET created_at = ? WHERE session_id = ?`,
			time.Now().UTC().Add(-d).Format("2006-01-02T15:04:05.000Z"), id); err != nil {
			t.Fatal(err)
		}
	}
	age(ResumeFor - time.Minute)
	if len(offered(t, db, chapterID)) != 1 {
		t.Error("a run just inside the limit is not offered")
	}
	age(ResumeFor + time.Minute)
	if got := offered(t, db, chapterID); len(got) != 0 {
		t.Errorf("offered %+v from too long ago", got)
	}
}

func savedPlace(t *testing.T, db *DB, id int64) string {
	t.Helper()
	var place string
	if err := db.QueryRow(`SELECT COALESCE(snapshot_json, '') FROM sessions WHERE id = ?`, id).Scan(&place); err != nil {
		t.Fatal(err)
	}
	return place
}

// The answer and its place are saved together or not at all.
func TestAttemptCarriesItsPlace(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	chapterID, ids := fixture(t, db, "하나", "둘")
	id := placed(t, db, chapterID, ids[0], ModeVocabFlip, `{"at":1}`)
	place := func() string { return savedPlace(t, db, id) }

	bad := attempt(id, 9999, StageFlip, true)
	bad.Snapshot = json.RawMessage(`{"at":2}`)
	if _, err := db.RecordAttempt(ctx, bad); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
	if place() != `{"at":1}` {
		t.Errorf("a refused answer moved the place to %s", place())
	}

	if _, err := db.RecordAttempt(ctx, attempt(id, ids[1], StageFlip, true)); err != nil {
		t.Fatal(err)
	}
	if place() != `{"at":1}` {
		t.Errorf("an answer without a place changed it to %q", place())
	}

	if _, err := db.EndSession(ctx, id); err != nil {
		t.Fatal(err)
	}
	if err := db.SaveSnapshot(ctx, id, `{}`); !errors.Is(err, ErrSessionClosed) {
		t.Errorf("err = %v, want ErrSessionClosed", err)
	}
	if err := db.SaveSnapshot(ctx, 9999, `{}`); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v, want ErrNotFound", err)
	}
}

// An answer whose reply was lost is sent again. It is one answer, in its own
// session only, and a second real try at the item is still a second row.
func TestAttemptSentTwiceIsKeptOnce(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	chapterID, ids := fixture(t, db, "하나")
	id := placed(t, db, chapterID, ids[0], ModeVocabLearn, `{}`)

	a := attempt(id, ids[0], StageMC, false)
	a.Key = "k1"
	first, err := db.RecordAttempt(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	a.Snapshot = json.RawMessage(`{"at":9}`)
	if again, err := db.RecordAttempt(ctx, a); err != nil || again != first {
		t.Errorf("sent again: id %d, err %v; want %d", again, err, first)
	}
	if s := savedPlace(t, db, id); s != `{"at":9}` {
		t.Errorf("place = %s, want the one sent last", s)
	}
	a.Key = "k2"
	if other, err := db.RecordAttempt(ctx, a); err != nil || other == first {
		t.Errorf("a new try: id %d, err %v", other, err)
	}
	a.SessionID, a.Key = placed(t, db, chapterID, ids[0], ModeVocabLearn, `{}`), "k1"
	if other, err := db.RecordAttempt(ctx, a); err != nil || other == first {
		t.Errorf("another session: id %d, err %v", other, err)
	}
}

// The first of two sentences is marked before there is an answer to keep it
// with. That place alone is worth coming back to, for as long as any other.
func TestOpenRunsOffersAPlaceWithNoAnswerYet(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	chapterID, _ := fixture(t, db, "하나")
	id, err := db.CreateSession(ctx, &chapterID, ModeSpeak)
	if err != nil {
		t.Fatal(err)
	}
	if got := offered(t, db, chapterID); len(got) != 0 {
		t.Errorf("a session with no place is offered: %+v", got)
	}
	if err := db.SaveSnapshot(ctx, id, `{"n":1}`); err != nil {
		t.Fatal(err)
	}
	if got := offered(t, db, chapterID); got[ModeSpeak].SessionID != id {
		t.Errorf("offered %+v, want session %d", got, id)
	}
	if _, err := db.Exec(`UPDATE sessions SET started_at = ?`,
		time.Now().UTC().Add(-ResumeFor-time.Hour).Format("2006-01-02T15:04:05.000Z")); err != nil {
		t.Fatal(err)
	}
	if got := offered(t, db, chapterID); len(got) != 0 {
		t.Errorf("offered after two weeks: %+v", got)
	}
}

// A page that closes sends all it has at once, and the last to land may not be
// the last that was made.
func TestAnOlderPlaceDoesNotReplaceANewerOne(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	chapterID, ids := fixture(t, db, "하나")
	id := placed(t, db, chapterID, ids[0], ModeReview, `{"by":"a","n":2,"at":"two"}`)

	for _, c := range []struct{ name, sent, want string }{
		{"older", `{"by":"a","n":1,"at":"one"}`, `{"by":"a","n":2,"at":"two"}`},
		{"newer", `{"by":"a","n":10,"at":"ten"}`, `{"by":"a","n":10,"at":"ten"}`},
		{"from another screen", `{"by":"b","n":1,"at":"on"}`, `{"by":"b","n":1,"at":"on"}`},
		{"from before places were numbered", `{"at":"old"}`, `{"at":"old"}`},
	} {
		// With an answer, which is kept either way, and on its own.
		a := attempt(id, ids[0], StageFlip, true)
		a.Snapshot = json.RawMessage(c.sent)
		if _, err := db.RecordAttempt(ctx, a); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if err := db.SaveSnapshot(ctx, id, c.sent); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got := savedPlace(t, db, id); got != c.want {
			t.Errorf("%s: place is %s, want %s", c.name, got, c.want)
		}
	}
	if err := db.SaveSnapshot(ctx, id, "null"); err != nil {
		t.Fatal(err)
	}
	if got := savedPlace(t, db, id); got != "" {
		t.Errorf("given up, the place is %s", got)
	}
}
