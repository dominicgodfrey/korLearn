// Command korlearn serves the study app on localhost.
//
// Content is reloaded from disk into SQLite on every start, so editing a lesson
// file and restarting is the whole authoring loop. Deleting the database file
// costs nothing but attempt history.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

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
	// Reading flags stops at the first word that is not one, so a stray word
	// would silently drop every setting after it.
	if flag.NArg() > 0 {
		log.Fatalf("unexpected argument %q: every setting needs its flag, e.g. -content content -content ..\\korlearn-content", flag.Arg(0))
	}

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

// Startup bounds. Both optional services are probed once so the log says what
// works, and neither probe may hold up the server: a wedged Ollama used to
// hang startup for the grader client's full three-minute timeout.
const (
	startupProbeTimeout = 2 * time.Second
	shutdownTimeout     = 5 * time.Second
	// readHeaderTimeout closes connections that never finish sending headers.
	// There is deliberately no write timeout: grading a written answer can
	// legitimately take tens of seconds on a cold model.
	readHeaderTimeout = 10 * time.Second
)

func run(cfg config) error {
	// Interrupt (Ctrl-C) and SIGTERM stop the server gracefully, so an
	// in-flight attempt is written and the database closed cleanly rather
	// than the process dying mid-request.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Bind before touching the database. Loading content retires whatever the
	// given directories do not contain, so a second korlearn started with
	// different ones and then stopped by "port in use" used to take the
	// private lessons out from under the first.
	var ln net.Listener
	dbPath := cfg.dbPath
	if cfg.prewarm {
		// Prewarming needs the lessons and no history, so it works on its own
		// copy and can run beside the app for the same reason.
		dbPath = ":memory:"
	} else {
		var err error
		ln, err = net.Listen("tcp", cfg.addr)
		if err != nil {
			if !portInUse(err) {
				return fmt.Errorf("cannot listen on %s: %w\n"+
					"  try another address with -addr, e.g. -addr localhost:8081", cfg.addr, err)
			}
			return fmt.Errorf("cannot listen on %s: %w\n"+
				"  port in use — is korlearn already running? pass -addr to use another port, e.g. -addr localhost:8081", cfg.addr, err)
		}
		// Shutdown closes it too; this covers an error on the way there.
		defer ln.Close()
	}

	// Read before the database is opened: started from the wrong folder, it
	// would otherwise leave an empty korlearn.db behind there.
	content, err := readContent(cfg.contentPaths)
	if err != nil {
		return err
	}
	db, err := store.Open(dbPath)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := content.save(ctx, db); err != nil {
		return err
	}
	log.Printf("loaded %d lessons from %s into %s", len(content.lessons), strings.Join(cfg.contentPaths, ", "), dbPath)

	// The sidecar is a separate process, so it can be started, stopped, or
	// missing independently. Serving uses short timeouts and remembers an
	// outage; prewarming is a batch nobody is waiting on clip by clip.
	audio := tts.New(cfg.ttsCache, cfg.ttsURL, cfg.ttsVoice)

	if cfg.prewarm {
		audio.Timeout = tts.PrewarmTimeout
		audio.DownFor = 0
		return prewarmAudio(ctx, db, audio)
	}

	// Also a separate process, and also optional. Ollama not running is the
	// normal state on a fresh machine, so it is reported once here and the
	// comprehension module falls back to self-assessment rather than the
	// binary refusing to serve anything.
	var grader *llm.Client
	if cfg.llmModel != "" {
		grader = llm.New(cfg.llmURL, cfg.llmModel)
		probeCtx, cancel := context.WithTimeout(ctx, startupProbeTimeout)
		err := grader.Available(probeCtx)
		cancel()
		if err != nil {
			log.Printf("grader: offline, written answers will be self-graded (%v)", err)
		} else {
			log.Printf("grader: grading written answers with %s", cfg.llmModel)
		}
	} else {
		log.Printf("grader: disabled (-llm-model is empty), written answers will be self-graded")
	}
	logAudioStatus(ctx, audio, cfg)

	mux := api.New(db, audio, grader).Routes()
	// Registered last and at the root, so every /api pattern above wins by
	// specificity and only unmatched paths reach the frontend.
	mux.Handle("/", api.StaticHandler(cfg.webDir))

	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: readHeaderTimeout,
	}
	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.Serve(ln) }()
	log.Printf("korLearn is running — open %s in your browser (Ctrl-C to stop)", browserURL(ln.Addr()))

	select {
	case err := <-serveErr:
		return err
	case <-ctx.Done():
	}

	log.Printf("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	err = srv.Shutdown(shutdownCtx)
	if errors.Is(err, context.DeadlineExceeded) {
		// Only grading or synthesis takes this long, and neither has anything
		// to save. Stopping it is not a failure.
		return srv.Close()
	}
	if err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}

// portInUse reports whether listening failed because something already does.
// Windows reports its own socket error, which Go does not equate with
// EADDRINUSE.
func portInUse(err error) bool {
	const wsaeaddrinuse = syscall.Errno(10048)
	return errors.Is(err, syscall.EADDRINUSE) || errors.Is(err, wsaeaddrinuse)
}

// logAudioStatus reports in one line whether play buttons will work: through
// the sidecar, from the cache alone, or not at all.
func logAudioStatus(ctx context.Context, audio *tts.Cache, cfg config) {
	sidecar, cached := audio.Status(ctx)
	switch {
	case sidecar:
		log.Printf("audio: sidecar reachable at %s", cfg.ttsURL)
	case cached:
		log.Printf("audio: sidecar not reachable at %s; serving cached clips from %s only", cfg.ttsURL, cfg.ttsCache)
	default:
		log.Printf("audio: offline (no sidecar at %s and no cached clips in %s)", cfg.ttsURL, cfg.ttsCache)
	}
}

// browserURL turns the bound address into something to paste into a browser.
// A wildcard or loopback bind is reached as localhost; the port is the real
// one, which matters when -addr asked for port 0.
func browserURL(addr net.Addr) string {
	tcp, ok := addr.(*net.TCPAddr)
	if !ok {
		return "http://" + addr.String()
	}
	host := tcp.IP.String()
	if tcp.IP.IsUnspecified() || tcp.IP.IsLoopback() {
		host = "localhost"
	}
	return "http://" + net.JoinHostPort(host, strconv.Itoa(tcp.Port))
}

// runLint reports vocabulary used before it is taught, and fails on coverage
// gaps.
//
// Vocabulary findings never fail the run. That check cannot be precise about an
// agglutinative language — see the lint package — so failing on its output
// would block real content over guesses. It is a prompt to look, not a verdict.
// Only a coverage gap or an unparseable file makes the command exit non-zero.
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

	// Checks with deliberately different weight. Vocabulary sequencing is a
	// heuristic over an agglutinative language and can only advise; coverage and
	// the answers of a sentence are set comparisons, and can be trusted to fail
	// the run.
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

	unlisted := lint.Sentences(lessons)
	if len(unlisted) > 0 {
		fmt.Println()
		for _, u := range unlisted {
			fmt.Println(u)
		}
	}

	fmt.Printf("\n%d lessons checked: %d to review, %d coverage gap(s), %d unlisted answer(s)\n",
		len(lessons), len(findings), len(gaps), len(unlisted))
	if len(unlisted) > 0 {
		return fmt.Errorf("%d unlisted answer(s): a sentence would mark each of these wrong", len(unlisted))
	}
	if len(gaps) > 0 {
		return fmt.Errorf("%d coverage gap(s): every word and grammar point must be exercised by its chapter's comprehension passages", len(gaps))
	}
	return nil
}

// prewarmAudio synthesizes everything with a play button up front so that no
// card in a study session ever waits on the model. Cached clips are skipped by
// the cache itself, which makes reruns cheap after adding a lesson.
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
			if v.Say != nil {
				texts = append(texts, v.Say.Korean)
			}
			// The entry, then what a miss can be lined up with and played: each
			// half of 은/는 by itself, and every other spelling that is right.
			forms := append([]string{v.Korean}, strings.Split(v.Korean, "/")...)
			for _, form := range append(forms, v.Accept...) {
				if spoken := spokenText(form); spoken != "" {
					texts = append(texts, spoken)
				}
			}
		}

		points, err := db.ChapterGrammar(ctx, c.ID)
		if err != nil {
			return err
		}
		for _, p := range points {
			if spoken := spokenText(p.ExampleKorean); spoken != "" {
				texts = append(texts, spoken)
				// Listen and repeat takes them one sentence at a time.
				for _, sentence := range koreanSentence.FindAllString(spoken, -1) {
					texts = append(texts, strings.TrimSpace(sentence))
				}
			}
		}

		passages, err := db.ChapterPassages(ctx, c.ID)
		if err != nil {
			return err
		}
		for _, p := range passages {
			texts = append(texts, spokenPassage(p.Korean))
			for _, q := range p.Questions {
				if spoken := spokenReference(q.Reference); spoken != "" {
					texts = append(texts, spoken)
				}
			}
		}

		exercises, err := db.ChapterExercises(ctx, c.ID)
		if err != nil {
			return err
		}
		for _, e := range exercises {
			texts = append(texts, exerciseTexts(e)...)
		}

		detail, err := db.ChapterByID(ctx, c.ID)
		if err != nil {
			return err
		}
		texts = append(texts, figureTexts(detail.Figures)...)

		slices.Sort(texts)
		for _, text := range slices.Compact(texts) {
			// Ctrl-C ends the batch rather than logging a failure for every
			// remaining word against a cancelled context.
			if err := ctx.Err(); err != nil {
				return err
			}
			if _, err := audio.Path(ctx, text); err != nil {
				log.Printf("  %s: %v", text, err)
				failed++
				continue
			}
			done++
		}
		log.Printf("chapter %d (%s): %d words, %d examples, %d exercises, %d passages",
			c.Position, c.Title, len(vocab), len(points), len(exercises), len(passages))
	}

	log.Printf("prewarm complete: %d synthesized or cached, %d failed", done, failed)
	if failed > 0 {
		return fmt.Errorf("%d clips could not be synthesized", failed)
	}
	return nil
}

// hangulText matches text worth sending to the voice.
var hangulText = regexp.MustCompile(`[가-힣]`)

// koreanSentence matches one sentence of an example. It has to agree with
// sentencesOf in web/src/sayable.ts.
var koreanSentence = regexp.MustCompile(`[^.?!]+[.?!]+`)

// exerciseTexts is what an exercise can play: the sound a listening drill asks
// about, the choices of a pick, which can each be heard after a wrong one, and
// the answer, which is read out once it is checked, by itself or in its sentence.
func exerciseTexts(e store.ExerciseItem) []string {
	var out []string
	var payload struct {
		Speak   string   `json:"speak"`
		Choices []string `json:"choices"`
	}
	if len(e.Payload) > 0 && json.Unmarshal(e.Payload, &payload) == nil {
		if payload.Speak != "" {
			out = append(out, payload.Speak)
		}
		for _, c := range payload.Choices {
			if spoken := spokenText(c); spoken != "" {
				out = append(out, spoken)
			}
		}
	}
	if e.Kind == seed.KindSentence {
		return append(out, e.Answer...)
	}
	if e.Kind != seed.KindFillBlank {
		return out
	}
	// Whichever right answer it was, the sentence is said with it.
	whole := false
	for _, a := range e.Answer {
		if sentence := filledIn(e.Prompt, a); sentence != "" {
			out, whole = append(out, sentence), true
		}
	}
	if whole {
		return out
	}
	// Any of them may be what a miss is lined up with and played as.
	for _, a := range e.Answer {
		if spoken := spokenText(a); spoken != "" {
			out = append(out, spoken)
		}
	}
	return out
}

// What filledIn looks at, as fillIn in web/src/sentence.ts does.
var (
	blank       = regexp.MustCompile(`_{2,}`)
	blankNote   = regexp.MustCompile(`\([^()]*\)`)
	notSentence = regexp.MustCompile(`(?i)[a-z+=→()\[\]]`)
)

// filledIn is a Korean sentence with the answer in its blank, as it is read
// aloud, or empty for a prompt that is not one. It has to agree with fillIn in
// web/src/sentence.ts.
func filledIn(prompt, answer string) string {
	parts := blank.Split(prompt, -1)
	if len(parts) != 2 || answer == "" {
		return ""
	}
	before, after := blankNote.ReplaceAllString(parts[0], ""), blankNote.ReplaceAllString(parts[1], "")
	if rest := before + after; !hangulText.MatchString(rest) || notSentence.MatchString(rest) {
		return ""
	}
	return strings.Join(strings.Fields(before+answer+after), " ")
}

// betweenForms is the slash in 은/는, which is read as a pause.
var betweenForms = regexp.MustCompile(`\s*/\s*`)

// spokenNote matches the notes in a label that are shown and not read aloud.
var spokenNote = regexp.MustCompile(`\[.*?\]|\(.*?\)`)

// spokenText is what a play button says for a label, or empty for one with
// nothing to pronounce. It has to agree with spokenText in web/src/answers.ts,
// or the clip prewarmed is not the clip asked for.
func spokenText(label string) string {
	if strings.ContainsAny(label, "+=") {
		return ""
	}
	spoken := betweenForms.ReplaceAllString(spokenNote.ReplaceAllString(label, ""), ", ")
	spoken = strings.Join(strings.Fields(spoken), " ")
	spoken = strings.ReplaceAll(spoken, " ,", ",")
	if hangulText.MatchString(spoken) {
		return spoken
	}
	// Only a pronunciation, like [으막]: read what it says.
	if inside := strings.Trim(label, "[]() "); hangulText.MatchString(inside) {
		return inside
	}
	return ""
}

var (
	roundNote  = regexp.MustCompile(`\(.*?\)`)
	latinText  = regexp.MustCompile(`[A-Za-z]`)
	hangulRuns = regexp.MustCompile(`[가-힣]+`)
)

// spokenReference is what is read aloud of a model answer: for one explained in
// English, its Korean alone. It has to agree with spokenReference in
// web/src/answers.ts.
func spokenReference(reference string) string {
	if !latinText.MatchString(roundNote.ReplaceAllString(reference, "")) {
		return spokenText(reference)
	}
	return strings.Join(hangulRuns.FindAllString(reference, -1), ", ")
}

// speakerName is the name in front of a line of dialogue.
var speakerName = regexp.MustCompile(`(?m)^[가-힣]+:[ \t]*`)

// spokenPassage is a passage as it is read aloud, without the names that say
// whose line it is. It has to agree with spokenPassage in web/src/answers.ts.
func spokenPassage(korean string) string {
	return speakerName.ReplaceAllString(korean, "")
}

// figureTexts is every Korean label a lesson's figures can play.
func figureTexts(raw json.RawMessage) []string {
	var figures []struct {
		Data struct {
			Rows   json.RawMessage `json:"rows"`
			Places []struct{ Ko string }
			People []struct{ Ko string }
			Events []struct{ Ko string }
		} `json:"data"`
	}
	if json.Unmarshal(raw, &figures) != nil {
		return nil
	}
	var out []string
	add := func(s string) {
		if s = strings.TrimSpace(s); hangulText.MatchString(s) {
			out = append(out, s)
		}
	}
	for _, f := range figures {
		for _, set := range [][]struct{ Ko string }{f.Data.Places, f.Data.People, f.Data.Events} {
			for _, x := range set {
				add(x.Ko)
			}
		}
		// A letter chart's rows are objects and a table's are lists of cells.
		var letters []struct {
			Cells []struct{ Say string }
		}
		var table [][]string
		switch {
		case json.Unmarshal(f.Data.Rows, &letters) == nil:
			for _, row := range letters {
				for _, c := range row.Cells {
					add(c.Say)
				}
			}
		case json.Unmarshal(f.Data.Rows, &table) == nil:
			for _, row := range table {
				for _, cell := range row {
					add(spokenText(cell))
				}
			}
		}
	}
	return out
}

// curriculum is what the content directories hold between them.
type curriculum struct {
	lessons []seed.Lesson
	graph   *skills.Graph
}

// readContent parses every lesson file and skill map.
//
// A missing content directory is fatal, and so is a set of directories with
// no lessons in it. The app has nothing to show without lessons, and starting
// anyway produced an empty chapter list with no hint why — most often because
// korlearn was run from a directory other than the repository root, where the
// relative default does not resolve. A private pack passed with -content that
// does not exist is almost always a typo, so it is not skipped either.
func readContent(paths []string) (curriculum, error) {
	var fsyss []fs.FS
	for _, path := range paths {
		if _, err := os.Stat(path); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return curriculum{}, fmt.Errorf("content directory %s not found: run korlearn from the repository root, or pass -content with the path to the lesson files", path)
			}
			return curriculum{}, fmt.Errorf("cannot read content directory %s: %w", path, err)
		}
		fsys := os.DirFS(path)
		// Each directory has to hold something. An empty private pack beside
		// a good public one would otherwise start normally with every private
		// lesson gone.
		// A directory of nothing but skill maps is fine.
		own, lessonErr := seed.LoadDir(fsys)
		maps, mapErr := skills.LoadDirs(fsys)
		if lessonErr == nil && mapErr == nil && len(own) == 0 && len(maps) == 0 {
			return curriculum{}, fmt.Errorf("content directory %s contains no lessons: pass -content with the path to the lesson files", path)
		}
		fsyss = append(fsyss, fsys)
	}

	lessons, err := seed.LoadDirs(fsyss...)
	if err != nil {
		// Bad content is fatal. Starting anyway would serve a curriculum that
		// silently disagrees with the files on disk.
		return curriculum{}, err
	}
	if len(lessons) == 0 {
		return curriculum{}, fmt.Errorf("content directory %s contains no lessons: pass -content with the path to the lesson files", strings.Join(paths, ", "))
	}
	list, err := skills.LoadDirs(fsyss...)
	if err != nil {
		return curriculum{}, err
	}
	graph, err := skills.Resolve(lessons, list)
	if err != nil {
		return curriculum{}, err
	}
	return curriculum{lessons, graph}, nil
}

// save loads the curriculum into the database, retiring what is no longer in it.
func (c curriculum) save(ctx context.Context, db *store.DB) error {
	if err := db.LoadLessons(ctx, c.lessons); err != nil {
		return err
	}
	if err := db.LoadSkills(ctx, c.graph); err != nil {
		return err
	}
	if len(c.graph.Skills) > 0 {
		log.Printf("skill map: %d skills, %d tagged items", len(c.graph.Skills), len(c.graph.Tags))
	}
	return nil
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
