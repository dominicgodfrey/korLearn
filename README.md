# korLearn

A local-first Korean study app that follows the *Integrated Korean* textbooks lesson by lesson, drills only what you have been taught so far, and grades typed Korean with a model running on your own machine.

<!-- TODO(Dom): screenshot of the chapter page (intro + five module tiles) -->
<!-- TODO(Dom): short GIF of the Learn module going from multiple choice to typed Hangul -->
<!-- TODO(Dom): screenshot of a graded comprehension answer showing the corrected sentence -->

## Why

I study Korean from *Integrated Korean*, and the tools I tried did not respect the book's order. A flashcard deck happily quizzes you with a lesson 12 word as a wrong answer during lesson 3, and almost nothing grades a full sentence you typed in Korean. korLearn is built around one rule: nothing you see, including the wrong answers in a multiple choice question, comes from a lesson you have not reached. Each lesson is a fixed path (intro, vocabulary, grammar, reading comprehension), and every step can also be opened on its own.

It is a single-user app meant to run on localhost. There is no account system and no cloud dependency.

## Highlights

- **One owner for "what has been taught".** Lessons share a single global `position`, and `internal/lexicon` is the only code that answers "what is unlocked at position N". Vocabulary lists, the lexicon given to the grader, and the multiple choice distractors all draw from it, so a new screen cannot quietly filter differently. Selecting rows is exact (SQL); checking whether free text stays inside the lexicon is a heuristic, because Korean is agglutinative (먹었어요 never substring-matches 먹다). The code keeps those two kinds of check separate and says so.
- **Content is linted like code.** Lessons are hand-written JSON parsed strictly: unknown fields are rejected, text is normalized to Unicode NFC, and every problem in a file is reported at once. `korlearn lint` warns about vocabulary used before it is taught, and *fails* if a chapter teaches a word or grammar point that none of its reading passages exercises.
- **A local model, measured instead of trusted.** Written answers are graded by `exaone3.5:7.8b` through Ollama into a strict JSON rubric (comprehension, grammar issues, vocabulary issues, corrected sentence, 0 to 3 score). Malformed replies are sent back for repair up to twice. Judgements that are plain facts are taken away from the model: an answer with no Hangul scores 0 without a round trip, and a correction that flips 네 to 아니요 or deletes a word the learner asserted demotes the score in code. A 30-case golden set (`testdata/grading_golden.json`) turns a model or prompt change into a number; the tuning commit records 29 of 30 matching, up from 24, with a 90% floor enforced by the test.
- **Append-only history.** Every answer is a row in an immutable `attempts` table, and every figure (what you can do now, what needs work, lesson scores, days practiced) is derived from it. Nothing is incrementally maintained, so no counter can drift, and the Progress page and the end-of-session screen share the same "first try" definition.
- **Review without a scheduler.** Words and patterns come back after 1, 3, 7, 16 and 35 days. The schedule is a pure function of that same table (`internal/review`), so there is no queue to maintain and the rule can change without a migration. Only typing a word moves it up, and never twice in a day.
- **Editing content never loses history.** Content is reloaded into SQLite on every start and matched on natural keys, so row ids survive edits. Content removed from a file is marked retired rather than deleted, and putting it back revives the original row and its history.
- **Optional services degrade instead of blocking.** Text-to-speech runs in a separate Python process behind a two-endpoint HTTP contract, with audio cached to disk by the Go side and a `-prewarm` pass to synthesize a whole lesson up front. With no TTS sidecar the browser's own Korean voice is used, and without one the play buttons remove themselves; with no Ollama, comprehension falls back to comparing your answer against the reference answer yourself. An answer that is the reference answer needs neither.

<!-- TODO(Dom): the golden cases were reworded when lesson 1 was rewritten (same mistakes, same verdicts). Re-run `go test ./internal/llm -run Golden -v` with exaone3.5:7.8b and update the 29 of 30 figure if it moved. -->

## Architecture

The app is one Go binary that serves a JSON API and the built React frontend. SQLite uses `modernc.org/sqlite` (pure Go, no cgo), and migrations are plain SQL files embedded in the binary.

```mermaid
flowchart LR
    UI["React SPA<br/>(Vite, TanStack Query)"] -->|/api| GO["korlearn binary<br/>net/http API + static files"]
    GO --> DB[("SQLite<br/>content + attempts")]
    FILES["content/*.json<br/>one file per lesson"] -->|parsed and loaded on start| GO
    GO -->|POST /synth, cached to disk| TTS["TTS sidecar<br/>Python, MeloTTS"]
    GO -->|/api/generate| LLM["Ollama<br/>exaone3.5:7.8b"]
```

| Package | Responsibility |
|---|---|
| `internal/seed` | Strict lesson parser and directory loader |
| `internal/lint` | Out-of-sequence vocabulary (warns) and comprehension coverage (fails) |
| `internal/lexicon` | The unlocked set for a position, and the Hangul token matcher |
| `internal/store` | SQLite schema, embedded migrations, idempotent content load, sessions and attempts |
| `internal/api` | HTTP handlers (Go 1.22 routing patterns), session snapshots, SPA fallback |
| `internal/review` | Which words and patterns are due back and when, derived from `attempts` |
| `internal/stats` | Every dashboard number, derived from `attempts` |
| `internal/llm` | Ollama client, grading prompt, rubric parsing, repair and demotion rules |
| `internal/tts` | Cache-through client for the speech sidecar |
| `web/` | React + TypeScript + Tailwind frontend |
| `sidecar/` | Korean TTS server (MeloTTS) with fixes for running it on Windows |

Two design notes worth reading in the source: `sidecar/README.md` explains why the TTS engine is MeloTTS (Kokoro, the original plan, has no Korean voices, and the MMS fallback synthesizes from romanization, which skips Korean sound changes), and `PLAN.md` is the full design document.

## Tech stack

- **Backend:** Go, `net/http`, SQLite via `modernc.org/sqlite`
- **Frontend:** React 19, TypeScript, Vite, React Router, TanStack Query, Tailwind CSS
- **Local AI:** Ollama with `exaone3.5:7.8b` for grading; MeloTTS in a Python 3.11 sidecar for speech

## Running locally

Requires Go 1.26+ and Node 22+. Ollama and the TTS sidecar are optional.

```bash
# build the frontend the binary serves
npm --prefix web ci
npm --prefix web run build

# start the app with the real lesson content
go run ./cmd/korlearn -content content
# open http://localhost:8080
```

On Windows, in PowerShell from the repository root:

```powershell
npm.cmd --prefix web ci
npm.cmd --prefix web run build
go build -o korlearn.exe ./cmd/korlearn
.\korlearn.exe
```

(`npm.cmd` rather than `npm`, because Windows blocks PowerShell scripts by default and `npm` is one there.)

The database (`korlearn.db`) and the audio cache (`cache\tts`) are created in the current folder; deleting the database only costs history, since lesson content is reloaded from `content/` on every start. Use `-addr localhost:8099` if 8080 is taken. To load a private content pack beside the public one, repeat the flag: `-content content -content ..\korlearn-content`.

Useful flags: `-db` (SQLite path, default `korlearn.db`), `-addr` (default `localhost:8080`), `-llm-model` (`-llm-model=` with nothing after it disables grading), `-tts-url` (default `http://localhost:8123`).

To grade written answers with the local model:

```bash
ollama pull exaone3.5:7.8b
```

For speech, set up the sidecar as described in [`sidecar/README.md`](sidecar/README.md), then optionally warm the audio cache:

```bash
go run ./cmd/korlearn -content content -prewarm
```

For frontend work, run the binary and `npm --prefix web run dev` side by side; Vite proxies `/api` to `localhost:8080`. `testdata/content` holds placeholder fixture lessons for UI development.

## Tests

```bash
go test ./...                              # parser, lint, lexicon, store, stats, API, LLM parsing
go run ./cmd/korlearn lint content         # content checks
npm --prefix web test                      # typed-answer matching, Hangul composing
go test ./internal/llm -run Golden -v      # grading golden set; needs Ollama and the model
```

The golden-set test skips itself when no model is reachable, so the ordinary suite needs neither Ollama nor a multi-gigabyte download.

## Project status

- The study modules are built and usable end to end, except conversation: intro, letters told apart by ear (Hangul lessons), vocabulary (word list, optional flashcards, and small sets of words that are met, picked, built from tiles and typed), grammar (example, matching, fill in the blank), listen and repeat, and reading comprehension with model grading. The Progress page is built.
- **Listen and repeat records you, and only for you.** You hear a sentence, say it from memory, then hear the two one after the other and mark yourself. The recording never leaves the page's memory, and there is no pronunciation score. Browsers allow the microphone only on `localhost` or over https; anywhere else you say it aloud without recording.
- **Conversation is not built yet.** The plan is text-first turns constrained to the unlocked lexicon, then push-to-talk speech input with faster-whisper; none of that exists in the code today. Nothing recognizes speech today: MeloTTS reads words, examples and passages aloud.
- Model-generated extra drills are designed in `PLAN.md` but not implemented.
- Three Hangul lessons and *Integrated Korean Beginning 1*, Lesson 1 are authored so far. The remaining lessons are content work against a schema and lint that already exist.

<!-- TODO(Dom): confirm this status still matches your local branch before pinning. -->

## Content and copyright

Each lesson file covers the same words and grammar patterns as the matching textbook lesson, so the app lines up with class. Everything else is original to this app: the characters and their situations, the reading passages, the example sentences, the explanations and the exercises, with vocabulary grouped by topic rather than in the book's order. The repository contains no textbook text, scans or audio; all speech is synthesized locally. This project is not affiliated with the textbook's authors or publisher.

<!-- TODO(Dom): confirm you are comfortable with lesson 1's word list being public, or move content/ into a private submodule. -->

## License

No license file yet. <!-- TODO(Dom): add a LICENSE (for example MIT) or state "all rights reserved". -->
