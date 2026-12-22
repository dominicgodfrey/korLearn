package seed

import (
	"errors"
	"fmt"
	"io/fs"
	"path"
	"slices"
	"strings"
)

// SkillMapFile is the file name reserved for skill maps inside a content tree.
const SkillMapFile = "skills.json"

// LoadDirs loads several content trees as one curriculum. The public repo's
// content/ and a private content pack (book text that cannot be published) are
// separate directories, but position is one global order, so a collision
// between them is as much an error as a collision inside one.
func LoadDirs(fsyss ...fs.FS) ([]Lesson, error) {
	var all []Lesson
	for _, fsys := range fsyss {
		ls, err := LoadDir(fsys)
		if err != nil {
			return nil, err
		}
		all = append(all, ls...)
	}
	type lessonKey struct {
		book   string
		lesson int
	}
	seen := make(map[int]Lesson, len(all))
	numbers := make(map[lessonKey]int, len(all))
	var errs []error
	for _, l := range all {
		// Chapters are stored by book and lesson number, so a second file with
		// the same pair would replace the first one's content on load.
		key := lessonKey{l.Book, l.LessonNo}
		if prev, dup := numbers[key]; dup {
			errs = append(errs, fmt.Errorf("%s lesson %d appears twice, at positions %d and %d",
				l.Book, l.LessonNo, prev, l.Position))
			continue
		}
		numbers[key] = l.Position
		if prev, dup := seen[l.Position]; dup {
			errs = append(errs, fmt.Errorf("position %d used by both %s lesson %d and %s lesson %d",
				l.Position, prev.Book, prev.LessonNo, l.Book, l.LessonNo))
			continue
		}
		seen[l.Position] = l
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	slices.SortFunc(all, func(a, b Lesson) int { return a.Position - b.Position })
	return all, nil
}

// LoadDir parses every .json file under fsys, recursively, and returns the
// lessons ordered by position.
//
// It fails on the first structural problem it cannot attribute to a single file
// (a duplicate position, say) but collects per-file parse errors so that one
// broken lesson does not hide the other nine.
func LoadDir(fsys fs.FS) ([]Lesson, error) {
	var (
		lessons []Lesson
		names   []string // parallel to lessons, for error messages
		errs    []error
	)

	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !strings.EqualFold(path.Ext(p), ".json") {
			return nil
		}
		// Skill maps share the content tree but are not lessons; the skills
		// package reads them.
		if strings.EqualFold(path.Base(p), SkillMapFile) {
			return nil
		}
		data, err := fs.ReadFile(fsys, p)
		if err != nil {
			errs = append(errs, err)
			return nil
		}
		l, err := Parse(p, data)
		if err != nil {
			errs = append(errs, err)
			return nil
		}
		lessons = append(lessons, l)
		names = append(names, p)
		return nil
	})
	if err != nil {
		return nil, err
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}

	// Position is the single global ordering the whole app depends on: a
	// collision would make "unlocked" ambiguous and silently reorder study.
	byPosition := make(map[int]string, len(lessons))
	for i, l := range lessons {
		if prev, dup := byPosition[l.Position]; dup {
			errs = append(errs, fmt.Errorf("position %d used by both %s and %s", l.Position, prev, names[i]))
			continue
		}
		byPosition[l.Position] = names[i]
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}

	slices.SortFunc(lessons, func(a, b Lesson) int { return a.Position - b.Position })
	return lessons, nil
}
