package main

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"encoding/json"

	"github.com/dominicgodfrey/korLearn/internal/store"
)

const publicLesson = `{"schemaVersion":3,"book":"Public","lesson":1,"position":1,"title":"One","intro":"Intro.",
 "vocab":[{"korean":"하나","english":["one"],"pos":"number","say":{"korean":"하나요.","english":"Just one."}},
  {"korean":"은/는","english":["topic particle"],"accept":["는/은"],"pos":"particle"},
  {"korean":"1학년","english":["freshman"],"accept":["일학년"],"pos":"noun"}],
 "grammarPoints":[{"id":"g","title":"G","explanation":"","example":{"korean":"예문 [예문]","english":"Example"}},
  {"id":"h","title":"H","explanation":"","example":{"korean":"누구예요? 저예요.","english":"Who is it? It's me."}}],
 "exercises":[
  {"kind":"fill_blank","grammarPoint":"g","prompt":"Listen","answer":["어"],"payload":{"speak":"어"}},
  {"kind":"fill_blank","grammarPoint":"g","prompt":"Sound","answer":["k"]},
  {"kind":"fill_blank","grammarPoint":"g","prompt":"Joined","answer":["ㅘ","와"]},
  {"kind":"fill_blank","grammarPoint":"g","prompt":"밥이에요? ___, 밥이에요. (yes)","answer":["네","예"],"english":"Is it rice? Yes, it is."},
  {"kind":"fill_blank","grammarPoint":"g","prompt":"ㄴ + ㅏ = ___","answer":["나"]},
  {"kind":"pick","prompt":"By ear","answer":["방"],"payload":{"speak":"방","choices":["반","방"]}},
  {"kind":"pick","prompt":"Letter","answer":["k"],"payload":{"choices":["k","t"]}},
  {"kind":"sentence","prompt":"It's rice.","answer":["이거 밥이에요.","이건 밥이에요."],"payload":{"decoys":["밥예요"]}}],
 "passages":[{"korean":"가: 책이에요?","questions":[{"q":"Said how?","reference":"[채기에요]: it links."},{"q":"Which?","reference":"책 (k), 밥 (p)"}]}],
 "figures":[
  {"id":"l","kind":"letters","title":"L","data":{"rows":[{"label":"x","cells":[{"glyph":"ㅏ","say":"아"}]}]}},
  {"id":"t","kind":"table","title":"T","data":{"columns":["a","b"],"rows":[["비(가) 오다","[으막]"],["plain","학생 (student)"]]}},
  {"id":"p","kind":"tree","title":"P","data":{"people":[{"id":"a","ko":"엄마","en":"mom","row":0,"col":0}]}}]}`

const privateLesson = `{"schemaVersion":3,"book":"Private","lesson":1,"position":2,"title":"Two","intro":"Intro.",
 "vocab":[{"korean":"둘","english":["two"],"pos":"number"}]}`

func contentDir(t *testing.T, files ...string) string {
	t.Helper()
	dir := t.TempDir()
	for i, f := range files {
		if err := os.WriteFile(filepath.Join(dir, string(rune('a'+i))+".json"), []byte(f), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func loadedDB(t *testing.T, dirs ...string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "korlearn.db")
	db, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := loadContent(db, dirs); err != nil {
		t.Fatal(err)
	}
	return path
}

func liveChapters(t *testing.T, path string) int {
	t.Helper()
	db, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	chapters, err := db.Chapters(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return len(chapters)
}

// Loading content retires every lesson the given directories lack, so a second
// process that never gets to serve must not have loaded anything.
func TestPortInUseLeavesTheDatabaseAlone(t *testing.T) {
	public, private := contentDir(t, publicLesson), contentDir(t, privateLesson)
	path := loadedDB(t, public, private)

	ln, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()

	err = run(config{addr: ln.Addr().String(), dbPath: path, contentPaths: dirList{public}})
	if err == nil || !strings.Contains(err.Error(), "cannot listen") {
		t.Fatalf("run on a taken port = %v", err)
	}
	if n := liveChapters(t, path); n != 2 {
		t.Errorf("%d live chapters after a failed start, want 2", n)
	}
}

func TestPrewarmCoversEveryPlayButtonAndLeavesTheDatabaseAlone(t *testing.T) {
	var mu sync.Mutex
	var spoken []string
	sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Text string }
		json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		spoken = append(spoken, body.Text)
		mu.Unlock()
		io.WriteString(w, "RIFF....WAVEfake")
	}))
	defer sidecar.Close()

	public, private := contentDir(t, publicLesson), contentDir(t, privateLesson)
	path := loadedDB(t, public, private)
	err := run(config{dbPath: path, contentPaths: dirList{public}, ttsCache: t.TempDir(), ttsURL: sidecar.URL, prewarm: true})
	if err != nil {
		t.Fatal(err)
	}

	slices.Sort(spoken)
	want := []string{"1학년", "나", "누구예요?", "누구예요? 저예요.", "는", "는, 은", "반", "밥이에요? 네, 밥이에요.", "밥이에요? 예, 밥이에요.", "방", "비 오다", "아", "어", "엄마", "예문", "와", "으막", "은", "은, 는", "이거 밥이에요.", "이건 밥이에요.", "일학년", "저예요.", "채기에요", "책, 밥", "책이에요?", "하나", "하나요.", "학생"}
	if !slices.Equal(spoken, want) {
		t.Errorf("prewarmed %q\n     want %q", spoken, want)
	}
	if n := liveChapters(t, path); n != 2 {
		t.Errorf("%d live chapters after prewarming part of the content, want 2", n)
	}
}

func TestEveryContentDirectoryMustHoldLessons(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	empty := t.TempDir()
	err = loadContent(db, []string{contentDir(t, publicLesson), empty})
	if err == nil || !strings.Contains(err.Error(), empty) {
		t.Errorf("empty pack beside a good one = %v, want an error naming it", err)
	}
}

// Only a taken port should be blamed on another korlearn.
func TestBadAddressIsNotCalledATakenPort(t *testing.T) {
	err := run(config{addr: "8080", dbPath: filepath.Join(t.TempDir(), "k.db"), contentPaths: dirList{"x"}})
	if err == nil || strings.Contains(err.Error(), "in use") {
		t.Errorf("run on %q = %v", "8080", err)
	}
}

func loadContent(db *store.DB, paths []string) error {
	c, err := readContent(paths)
	if err != nil {
		return err
	}
	return c.save(context.Background(), db)
}

// Started from the wrong folder, it must not leave a database behind.
func TestNoDatabaseWithoutContent(t *testing.T) {
	db := filepath.Join(t.TempDir(), "k.db")
	err := run(config{addr: "localhost:0", dbPath: db, contentPaths: dirList{filepath.Join(t.TempDir(), "missing")}})
	if err == nil {
		t.Fatal("started without content")
	}
	if _, err := os.Stat(db); err == nil {
		t.Error("a database was left behind")
	}
}
