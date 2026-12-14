// Command korlearn serves the study app on localhost.
//
// Content is reloaded from disk into SQLite on every start, so editing a lesson
// file and restarting is the whole authoring loop. Deleting the database file
// costs nothing but attempt history.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/dominicgodfrey/korLearn/internal/api"
	"github.com/dominicgodfrey/korLearn/internal/lint"
	"github.com/dominicgodfrey/korLearn/internal/llm"
	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
	"github.com/dominicgodfrey/korLearn/internal/tts"
)

func main() {
	// `korlearn lint [dir]` reads content straight from disk and never touches
	// the database, so it is handled before any of the server flags.
	if len(os.Args) > 1 && os.Args[1] == "lint" {
		dirs := []string{"content"}
		if len(os.Args) > 2 {
			dirs = os.Args[2:]
		}
		if err := runLint(dirs); err != nil {
			log.Fatal(err)
		}
		return
	}

	var cfg config
	flag.StringVar(&cfg.addr, "addr", "localhost:8080", "listen address")
	flag.StringVar(&cfg.dbPath, "db", "korlearn.db", "path to the SQLite database")
	flag.Var(&cfg.contentPaths, "content", "directory of seed lesson files and skill maps; repeat to add a private content pack (default \"content\")")
	flag.StringVar(&cfg.ttsCache, "tts-cache", "cache/tts", "directory for synthesized audio")
	flag.StringVar(&cfg.ttsURL, "tts-url", "http://localhost:8123", "base URL of the Python TTS sidecar")
	flag.StringVar(&cfg.ttsVoice, "tts-voice", "", "sidecar voice (empty uses the sidecar default)")
	flag.StringVar(&cfg.webDir, "web", "web/dist", "directory of built frontend assets")
	flag.StringVar(&cfg.llmURL, "llm-url", "http://localhost:11434", "base URL of the Ollama server")
	flag.StringVar(&cfg.llmModel, "llm-model", "exaone3.5:7.8b", "model used to grade written answers (empty disables grading)")
	prewarm := flag.Bool("prewarm", false, "synthesize every vocab word into the audio cache, then exit")
	flag.Parse()

	cfg.prewarm = *prewarm
	if len(cfg.contentPaths) == 0 {
		cfg.contentPaths = dirList{"content"}
	}
	if err := run(cfg); err != nil {
		log.Fatal(err)
	}
}

type config struct {
	addr         string
	dbPath       string
	contentPaths dirList
	ttsCache     string
	ttsURL       string
	ttsVoice     string
	webDir       string
	llmURL       string
	llmModel     string
	prewarm      bool
}

func run(cfg config) error {
	db, err := store.Open(cfg.dbPath)
	if err != nil {
		return err
	}
	defer db.Close()

	lessons, err := loadContent(context.Background(), db, cfg.contentPaths)
	if err != nil {
		return err
	}
	log.Printf("loaded %d lessons from %s into %s", lessons, strings.Join(cfg.contentPaths, ", "), cfg.dbPath)

	// The sidecar is a separate process and is not contacted until the first
	// audio request, so it can be started, stopped, or missing independently.
	audio := tts.New(cfg.ttsCache, cfg.ttsURL, cfg.ttsVoice)

	if cfg.prewarm {
		return prewarmAudio(context.Background(), db, audio)
	}

	// Also a separate process, and also optional. Ollama not running is the
	// normal state on a fresh machine, so it is reported once here and the
	// comprehension module falls back to self-assessment rather than the
	// binary refusing to serve anything.
	var grader *llm.Client
	if cfg.llmModel != "" {
		grader = llm.New(cfg.llmURL, cfg.llmModel)
		if err := grader.Available(context.Background()); err != nil {
			log.Printf("written answers will be self-graded: %v", err)
		} else {
			log.Printf("grading written answers with %s", cfg.llmModel)
		}
	}

	mux := api.New(db, audio, grader).Routes()
	// Registered last and at the root, so every /api pattern above wins by
	// specificity and only unmatched paths reach the frontend.
	mux.Handle("/", api.StaticHandler(cfg.webDir))

	log.Printf("listening on http://%s", cfg.addr)
	return http.ListenAndServe(cfg.addr, mux)
}

// runLint reports vocabulary used before it is taught.
//
// It always exits 0, even with findings. The check cannot be precise about an
// agglutinative language — see the lint package — so failing on its output
// would block real content over guesses. It is a prompt to look, not a verdict.
func runLint(dirs []string) error {
	var fsyss []fs.FS
	for _, dir := range dirs {
		// os.DirFS defers opening, so a missing directory would otherwise
		// surface as a bare syscall error naming "." rather than the path.
		if _, err := os.Stat(dir); err != nil {
			return fmt.Errorf("cannot read content directory %s: %w", dir, err)
		}
		fsyss = append(fsyss, os.DirFS(dir))
	}

	lessons, err := seed.LoadDirs(fsyss...)
	if err != nil {
		// Unparseable content is a genuine error, unlike a lint finding.
		return err
	}
	// A broken skill map is an error too: it is a set of references that
	// either resolve or do not.
	list, err := skills.LoadDirs(fsyss...)
	if err != nil {
		return err
	}
	graph, err := skills.Resolve(lessons, list)
	if err != nil {
		return err
	}
	fmt.Printf("skill map: %d skills, %d tagged items\n\n", len(graph.Skills), len(graph.Tags))

	// Two checks with deliberately different weight. Vocabulary sequencing is a
	// heuristic over an agglutinative language and can only advise; coverage is
	// a set comparison and can be trusted to fail the run.
	findings := lint.Run(lessons)
	for _, f := range findings {
		fmt.Println(f)
	}
	gaps := lint.Coverage(lessons)
	if len(gaps) > 0 {
		fmt.Println()
		for _, g := range gaps {
			fmt.Println(g)
		}
	}

	fmt.Printf("\n%d lessons checked: %d to review, %d coverage gap(s)\n",
		len(lessons), len(findings), len(gaps))
	if len(gaps) > 0 {
		return fmt.Errorf("%d coverage gap(s): every word and grammar point must be exercised by its chapter's comprehension passages", len(gaps))
	}
	return nil
}

// prewarmAudio synthesizes every vocab word up front so that no card in a study
// session ever waits on the model. Cached words are skipped by the cache
// itself, which makes reruns cheap after adding a lesson.
//
// Failures are counted and reported rather than fatal: one word the sidecar
// chokes on should not abandon the other several hundred.
func prewarmAudio(ctx context.Context, db *store.DB, audio *tts.Cache) error {
	chapters, err := db.Chapters(ctx)
	if err != nil {
		return err
	}

	var done, failed int
	for _, c := range chapters {
		// Everything with a play button next to it, not only the word list:
		// the grammar module speaks its examples and comprehension speaks its
		// passages, and a warm cache that stops at vocabulary still leaves two
		// modules waiting on the model.
		var texts []string

		vocab, err := db.ChapterVocab(ctx, c.ID)
		if err != nil {
			return err
		}
		for _, v := range vocab {
			texts = append(texts, v.Korean)
		}

		points, err := db.ChapterGrammar(ctx, c.ID)
		if err != nil {
			return err
		}
		for _, p := range points {
			texts = append(texts, p.ExampleKorean)
		}

		passages, err := db.ChapterPassages(ctx, c.ID)
		if err != nil {
			return err
		}
		for _, p := range passages {
			texts = append(texts, p.Korean)
		}

		for _, text := range texts {
			if _, err := audio.Path(ctx, text); err != nil {
				log.Printf("  %s: %v", text, err)
				failed++
				continue
			}
			done++
		}
		log.Printf("chapter %d (%s): %d words, %d examples, %d passages",
			c.Position, c.Title, len(vocab), len(points), len(passages))
	}

	log.Printf("prewarm complete: %d synthesized or cached, %d failed", done, failed)
	if failed > 0 {
		return fmt.Errorf("%d words could not be synthesized", failed)
	}
	return nil
}

// loadContent parses and loads every lesson file, returning how many it found.
//
// A missing content directory is not an error: it is the state of a fresh
// checkout, and refusing to start would make the API impossible to exercise
// before any lesson has been written.
func loadContent(ctx context.Context, db *store.DB, paths []string) (int, error) {
	var fsyss []fs.FS
	for _, path := range paths {
		if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
			log.Printf("no content directory at %s; skipping it", path)
			continue
		}
		fsyss = append(fsyss, os.DirFS(path))
	}

	lessons, err := seed.LoadDirs(fsyss...)
	if err != nil {
		// Bad content is fatal. Starting anyway would serve a curriculum that
		// silently disagrees with the files on disk.
		return 0, err
	}
	list, err := skills.LoadDirs(fsyss...)
	if err != nil {
		return 0, err
	}
	graph, err := skills.Resolve(lessons, list)
	if err != nil {
		return 0, err
	}
	if err := db.LoadLessons(ctx, lessons); err != nil {
		return 0, err
	}
	if err := db.LoadSkills(ctx, graph); err != nil {
		return 0, err
	}
	if len(graph.Skills) > 0 {
		log.Printf("skill map: %d skills, %d tagged items", len(graph.Skills), len(graph.Tags))
	}
	return len(lessons), nil
}

// dirList is a repeatable -content flag. The public content/ directory and a
// private content pack (book text that must not be committed to a public repo)
// load as one curriculum.
type dirList []string

func (d *dirList) String() string { return strings.Join(*d, ",") }

func (d *dirList) Set(v string) error {
	*d = append(*d, v)
	return nil
}
