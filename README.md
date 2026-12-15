# korLearn

A localhost study app for Korean, built lesson by lesson around the Integrated
Korean textbooks. Pick a chapter and walk it in order: what the chapter is for,
its vocabulary, its grammar, then a reading passage you answer in full Korean
sentences. Every answer is kept, so the Progress page can show grades over
time, a practice calendar, and the words and patterns you keep missing.

It is a single Go binary serving a React front end, with SQLite for history.
Two local AI services are optional and the app works without either:

- **Grading** of written answers by a local model through Ollama. Without it,
  you mark your own answer against the model answer.
- **Pronunciation audio** from a MeloTTS sidecar. Without it (and without
  cached clips), play buttons are simply not shown.

## Quick start (Windows, PowerShell)

Needs Go 1.26+ and Node 20+. Run everything from the repository root.

```powershell
npm --prefix web ci
npm --prefix web run build
go build -o korlearn.exe ./cmd/korlearn
.\korlearn.exe
```

Then open http://localhost:8080. The database (`korlearn.db`) and the audio
cache (`cache\tts`) are created in the current folder; deleting the database
only costs history, since lesson content is reloaded from `content/` on every
start. Use `-addr localhost:8099` if 8080 is taken.

### Optional: grading

Install [Ollama](https://ollama.com), then:

```powershell
ollama pull exaone3.5:7.8b
```

Restart `korlearn.exe`; the startup log says whether grading is on.

### Optional: audio

Set up the sidecar as described in [sidecar/README.md](sidecar/README.md),
start it, then fill the cache once:

```powershell
.\korlearn.exe -prewarm
```

Cached clips keep playing even when the sidecar is stopped.

## Development

```powershell
go test ./...
go run ./cmd/korlearn lint content    # sequencing and coverage checks
```

Front-end work runs Vite beside the binary; see [web/README.md](web/README.md).

## Where things are

| Path | What |
|---|---|
| `content/` | One JSON file per lesson. Schema and rules in [content/README.md](content/README.md) |
| `cmd/korlearn` | The binary: server, `lint`, `-prewarm` |
| `internal/` | Store, stats, grading client, audio cache, HTTP API |
| `web/` | React + TypeScript front end |
| `sidecar/` | Python text-to-speech service |
| `PLAN.md` | Design decisions and the reasoning behind them |
