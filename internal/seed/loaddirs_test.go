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
