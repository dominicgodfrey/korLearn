package api

import (
	"bytes"
	"encoding/json"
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

// The point of the feature: save state, reload, get the same state back.
func TestSnapshotRoundTrip(t *testing.T) {
	srv, _ := newTestServer(t)
	id := strconv.FormatInt(newSession(t, srv), 10)
	path := "/api/sessions/" + id + "/snapshot"

	const state = `{"queue":[3,1,2],"index":1,"stage":"mc","history":[{"item":3,"correct":false}]}`
	if code := put(t, srv, path, state); code != http.StatusNoContent {
		t.Fatalf("put status = %d, want 204", code)
	}

	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)

	// Compared as JSON, since the server stores it verbatim but need not
	// promise byte equality.
	var got, want any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatalf("response is not JSON: %s", body)
	}
	json.Unmarshal([]byte(state), &want)
	if !jsonEqual(got, want) {
		t.Errorf("got %s, want %s", body, state)
	}
}

// Overwriting on every advance is the expected usage, not an edge case.
func TestSnapshotOverwrites(t *testing.T) {
	srv, _ := newTestServer(t)
	path := "/api/sessions/" + strconv.FormatInt(newSession(t, srv), 10) + "/snapshot"

	put(t, srv, path, `{"index":1}`)
	put(t, srv, path, `{"index":2}`)

	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if !bytes.Contains(body, []byte(`"index":2`)) {
		t.Errorf("body = %s, want the second snapshot", body)
	}
}

// A session with nothing saved yet is not an error.
func TestSnapshotAbsentIsNull(t *testing.T) {
	srv, _ := newTestServer(t)
	path := "/api/sessions/" + strconv.FormatInt(newSession(t, srv), 10) + "/snapshot"

	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK || strings.TrimSpace(string(body)) != "null" {
		t.Errorf("status %d body %s, want 200 null", resp.StatusCode, body)
	}
}

// Ending a session clears its snapshot; there is nothing left to resume.
func TestSnapshotClearedAndRefusedAfterEnd(t *testing.T) {
	srv, _ := newTestServer(t)
	id := newSession(t, srv)
	path := "/api/sessions/" + strconv.FormatInt(id, 10) + "/snapshot"

	put(t, srv, path, `{"index":1}`)
	if code := post(t, srv, "/api/sessions/"+strconv.FormatInt(id, 10)+"/end", "", nil); code != http.StatusOK {
		t.Fatalf("end status = %d", code)
	}

	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if strings.TrimSpace(string(body)) != "null" {
		t.Errorf("snapshot survived the session ending: %s", body)
	}

	if code := put(t, srv, path, `{"index":2}`); code != http.StatusConflict {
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

func jsonEqual(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}
