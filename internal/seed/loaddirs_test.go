package seed

import (
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

func lessonJSON(book string, pos int) string {
	return `{"schemaVersion":3,"book":"` + book + `","lesson":1,"position":` + strconv.Itoa(pos) +
		`,"title":"t","intro":"i","vocab":[]}`
}

func TestLoadDirsMergesAndSkipsSkillMaps(t *testing.T) {
	public := fstest.MapFS{
		"a/L01.json":  {Data: []byte(lessonJSON("A", 2))},
		"skills.json": {Data: []byte(`{"not":"a lesson"}`)},
	}
	private := fstest.MapFS{"b/L01.json": {Data: []byte(lessonJSON("B", 1))}}
	ls, err := LoadDirs(public, private)
	if err != nil {
		t.Fatal(err)
	}
	if len(ls) != 2 || ls[0].Book != "B" || ls[1].Book != "A" {
		t.Errorf("want B then A by position, got %+v", ls)
	}
}

func TestLoadDirsRejectsPositionCollision(t *testing.T) {
	a := fstest.MapFS{"L01.json": {Data: []byte(lessonJSON("A", 1))}}
	b := fstest.MapFS{"L01.json": {Data: []byte(lessonJSON("B", 1))}}
	if _, err := LoadDirs(a, b); err == nil || !strings.Contains(err.Error(), "position 1") {
		t.Fatalf("got %v", err)
	}
}

// Chapters are keyed by book and lesson number, so the second of two such
// files would silently replace the first.
func TestLoadDirsRejectsRepeatedLesson(t *testing.T) {
	file := func(position string) *fstest.MapFile {
		return &fstest.MapFile{Data: []byte(`{"schemaVersion":3,"book":"B","lesson":1,"position":` + position +
			`,"title":"T","intro":"I","vocab":[]}`)}
	}
	one, two := fstest.MapFS{"a.json": file("1")}, fstest.MapFS{"b.json": file("2")}
	if _, err := LoadDirs(one, two); err == nil {
		t.Error("the same lesson in two directories was accepted")
	}
	if _, err := LoadDirs(fstest.MapFS{"a.json": file("1"), "b.json": file("2")}); err == nil {
		t.Error("the same lesson twice in one directory was accepted")
	}
}

func TestParsePick(t *testing.T) {
	lesson := func(answer, payload string) []byte {
		return []byte(`{"schemaVersion":3,"book":"B","lesson":1,"position":1,"title":"T","intro":"I","vocab":[],
			"exercises":[{"kind":"pick","prompt":"P","answer":` + answer + `,"payload":` + payload + `}]}`)
	}
	for _, ok := range []struct {
		answer, payload string
		byEar           bool
	}{
		{`["b"]`, `{"choices":["a","b"]}`, false},
		{`["어"]`, `{"choices":["아","어","오","우"],"speak":"어"}`, true},
		// Accepted for typing, but not offered: nothing on screen is marked wrong.
		{`["k","ㄱ"]`, `{"choices":["k","t"]}`, false},
	} {
		l, err := Parse("ok", lesson(ok.answer, ok.payload))
		if err != nil {
			t.Errorf("%s %s: %v", ok.answer, ok.payload, err)
			continue
		}
		if got := l.Exercises[0].ByEar(); got != ok.byEar {
			t.Errorf("%s: ByEar = %v, want %v", ok.payload, got, ok.byEar)
		}
	}
	for _, bad := range []struct{ why, answer, payload string }{
		{"no payload", `["a"]`, `null`},
		{"one choice", `["a"]`, `{"choices":["a"]}`},
		{"five choices", `["a"]`, `{"choices":["a","b","c","d","e"]}`},
		{"a choice twice", `["a"]`, `{"choices":["a","b","b"]}`},
		{"a choice twice but for a space", `["a"]`, `{"choices":["a","b","b "]}`},
		{"an empty choice", `["a"]`, `{"choices":["a"," "]}`},
		{"the answer is not offered", `["a"]`, `{"choices":["b","c"]}`},
		{"two right choices", `["a","b"]`, `{"choices":["a","b"]}`},
		{"an empty sound", `["a"]`, `{"choices":["a","b"],"speak":""}`},
	} {
		if _, err := Parse("bad", lesson(bad.answer, bad.payload)); err == nil {
			t.Errorf("%s was accepted", bad.why)
		}
	}
}

func TestParseMatchingAndBOM(t *testing.T) {
	lesson := func(payload string) []byte {
		return []byte("\xef\xbb\xbf" + `{"schemaVersion":3,"book":"B","lesson":1,"position":1,"title":"T","intro":"I","vocab":[],
			"exercises":[{"kind":"matching","prompt":"P","answer":["a"],"payload":` + payload + `}]}`)
	}
	if _, err := Parse("ok", lesson(`{"pairs":[["a","1"],["b","2"]]}`)); err != nil {
		t.Errorf("good pairs behind a byte order mark: %v", err)
	}
	for _, bad := range []string{
		`{}`, `{"pairs":[]}`, `{"pairs":[["a"]]}`, `{"pairs":[["a","1"],["a","2"]]}`, `{"pairs":[["a","1"],["b","1"]]}`,
	} {
		if _, err := Parse("bad", lesson(bad)); err == nil {
			t.Errorf("payload %s was accepted; the exercise could never be finished", bad)
		}
	}
}

// A second lesson pasted below the first must not vanish without a word.
func TestDecodeStrictRefusesWhatFollowsTheObject(t *testing.T) {
	var v map[string]int
	if err := DecodeStrict([]byte("\ufeff{\"a\":1}\n\n"), &v); err != nil || v["a"] != 1 {
		t.Errorf("a clean file: %v, %v", v, err)
	}
	for _, tail := range []string{`{"a":2}`, "}}", "x"} {
		if err := DecodeStrict([]byte(`{"a":1}`+"\n"+tail), &v); err == nil {
			t.Errorf("%q after the object was accepted", tail)
		}
	}
}
