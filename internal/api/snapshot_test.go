package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/store"
)

func put(t *testing.T, srv *httptest.Server, path, body string) int {
	t.Helper()
	req, err := http.NewRequest(http.MethodPut, srv.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, resp.Body)
	return resp.StatusCode
}

func newSession(t *testing.T, srv *httptest.Server) int64 {
	t.Helper()
	var created struct {
		ID int64 `json:"id"`
	}
	if code := post(t, srv, "/api/sessions", `{"chapterId":1,"mode":"vocab_flip"}`, &created); code != http.StatusCreated {
		t.Fatalf("create session status = %d", code)
	}
	return created.ID
}

// savedPlace is what the server holds for a session, empty for nothing.
func savedPlace(t *testing.T, db *store.DB, id int64) string {
	t.Helper()
	var place string
	if err := db.QueryRow(`SELECT COALESCE(snapshot_json, '') FROM sessions WHERE id = ?`, id).Scan(&place); err != nil {
		t.Fatal(err)
	}
	return place
}

// Kept as it was sent, and overwritten on every advance, which is the expected
// use and not an edge case. Ending the session clears it: there is nothing left
// to resume.
func TestSnapshotIsKeptUntilTheEnd(t *testing.T) {
	srv, db := newTestServer(t)
	id := newSession(t, srv)
	session := "/api/sessions/" + strconv.FormatInt(id, 10)
	if got := savedPlace(t, db, id); got != "" {
		t.Errorf("a new session holds %s", got)
	}

	for _, state := range []string{`{"index":1}`, `{"queue":[3,1,2],"index":1,"history":[{"item":3,"correct":false}]}`} {
		if code := put(t, srv, session+"/snapshot", state); code != http.StatusNoContent {
			t.Fatalf("put status = %d, want 204", code)
		}
		if got := savedPlace(t, db, id); got != state {
			t.Errorf("got %s, want %s", got, state)
		}
	}

	if code := post(t, srv, session+"/end", "", nil); code != http.StatusOK {
		t.Fatalf("end status = %d", code)
	}
	if got := savedPlace(t, db, id); got != "" {
		t.Errorf("snapshot survived the session ending: %s", got)
	}
	if code := put(t, srv, session+"/snapshot", `{"index":2}`); code != http.StatusConflict {
		t.Errorf("put after end status = %d, want 409", code)
	}
}

func TestSnapshotValidation(t *testing.T) {
	srv, _ := newTestServer(t)
	id := strconv.FormatInt(newSession(t, srv), 10)

	tests := []struct {
		name string
		path string
		body string
		want int
	}{
		{"malformed json", "/api/sessions/" + id + "/snapshot", `{"index":`, http.StatusBadRequest},
		{"unknown session", "/api/sessions/9999/snapshot", `{"index":1}`, http.StatusNotFound},
		{"bad id", "/api/sessions/abc/snapshot", `{"index":1}`, http.StatusBadRequest},
		{"oversized", "/api/sessions/" + id + "/snapshot",
			`{"junk":"` + strings.Repeat("x", MaxSnapshotBytes) + `"}`, http.StatusRequestEntityTooLarge},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if code := put(t, srv, tt.path, tt.body); code != tt.want {
				t.Errorf("status = %d, want %d", code, tt.want)
			}
		})
	}
}

// openSessions reads the runs on offer for a query, keyed by mode.
func openSessions(t *testing.T, srv *httptest.Server, query string) map[string]store.OpenRun {
	t.Helper()
	var runs []store.OpenRun
	if code := get(t, srv, "/api/sessions/open?"+query, &runs); code != http.StatusOK {
		t.Fatalf("status = %d, want 200", code)
	}
	byMode := map[string]store.OpenRun{}
	for _, r := range runs {
		byMode[r.Mode] = r
	}
	return byMode
}

// An answer carries the place it leads to, and the run is then offered with it
// until it ends.
func TestOpenSessions(t *testing.T) {
	srv, _ := newTestServer(t)
	if got := openSessions(t, srv, "chapterId=1"); len(got) != 0 {
		t.Errorf("open = %v before any session", got)
	}

	id := newSession(t, srv)
	attempt := `{"sessionId":` + strconv.FormatInt(id, 10) + `,"itemType":"vocab","itemId":1,"stage":"flip","correct":true,` +
		`"originalCorrect":true,"userAnswer":"","elapsedMs":1,"key":"a","snapshot":{"index":1}}`
	for range 2 {
		if code := post(t, srv, "/api/attempts", attempt, nil); code != http.StatusCreated {
			t.Fatalf("attempt status = %d, want 201", code)
		}
	}
	got := openSessions(t, srv, "chapterId=1")["vocab_flip"]
	if got.SessionID != id || string(got.Snapshot) != `{"index":1}` {
		t.Errorf("open = %+v, want session %d at index 1", got, id)
	}
	if got := openSessions(t, srv, "chapterId=2"); len(got) != 0 {
		t.Errorf("another lesson offers %v", got)
	}
	if got := openSessions(t, srv, ""); len(got) != 0 {
		t.Errorf("practice offers %v", got)
	}

	// A null place is a run given up.
	path := "/api/sessions/" + strconv.FormatInt(id, 10) + "/snapshot"
	if code := put(t, srv, path, "null"); code != http.StatusNoContent {
		t.Fatalf("clear status = %d", code)
	}
	if got := openSessions(t, srv, "chapterId=1"); len(got) != 0 {
		t.Errorf("open = %v after it was given up", got)
	}
	put(t, srv, path, `{"index":2}`)
	post(t, srv, "/api/sessions/"+strconv.FormatInt(id, 10)+"/end", "", nil)
	if got := openSessions(t, srv, "chapterId=1"); len(got) != 0 {
		t.Errorf("open = %v after it ended", got)
	}

	if code := get(t, srv, "/api/sessions/open?chapterId=x", nil); code != http.StatusBadRequest {
		t.Errorf("bad lesson id = %d, want 400", code)
	}
}
