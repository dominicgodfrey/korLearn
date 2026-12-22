# web/

Vite + React + TypeScript + Tailwind. The Go binary serves `web/dist` in
production and knows nothing about Vite.

## Running

Two processes in development. The binary owns the API; Vite owns the page and
proxies `/api` to it.

```bash
go run ./cmd/korlearn -content testdata/content -db fixture.db
```

```bash
npm --prefix web run dev
```

The proxy in `vite.config.ts` targets `localhost:8080`, the binary's default
`-addr`. If the binary runs elsewhere, point the proxy at it with
`KORLEARN_API=http://localhost:8099 npm --prefix web run dev`.

To see what the binary actually ships, build first and skip Vite:

```bash
npm --prefix web run build
```

`testdata/content` holds fixture lessons — placeholder Korean, not curriculum —
so the UI can be developed before real content exists. Point `-content` at
`content/` for the real thing.

## Layout

```
src/
  api.ts            fetch helpers + types mirroring the Go structs
  modules.ts        the five study modules, in flow order
  answers.ts        whether a typed answer is right
  mistakes.ts       what is different when it is nearly right
  hangul.ts         syllables from keys, and back
  koreanKeys.ts     whether our Korean keys are on in this browser
  components/       shared shell
  pages/            one file per route
```

`api.ts` types are hand-written rather than generated. The surface is small,
and a generator is a build step to maintain for a handful of shapes; if they
drift, `tsc` catches it at the call site.

## What exists

The chapter list, the chapter page, and four of the five study modules. Only
conversation is still marked "Coming soon".

```
/                            chapter list
/progress                    dashboard: grades, heatmap, trouble spots
/chapters/:id                chapter hub: intro, counts, module tiles
/chapters/:id/words          the word list (reference — records nothing)
/chapters/:id/flashcards     flip, in whichever direction you choose
/chapters/:id/learn          multiple choice, then typed, until every word sticks
/chapters/:id/grammar        per point: example, then matching, then fill-in-blank
/chapters/:id/comprehension  passage, typed answers, graded by the local model
```

Both background services are optional and degrade rather than block. The app
asks `/api/health` once up front. With no Ollama running, comprehension falls
back to marking your own answer against the model answer and says so once. With
no TTS sidecar and no cached audio, play buttons are not shown at all.

## Typing Korean

Every written answer goes in `components/KoreanField.tsx`. With "Korean keys"
on, the default where there is a mouse and a real keyboard, a key types the
Hangul at its place on the standard Korean layout, whatever the computer is set
to, and the keyboard under the field shows which. It turns itself off the
moment the computer's own input method composes anything, so nothing is typed
twice. On a phone it is off, because the phone's keyboard is better; switched
on, it takes the bottom of the screen instead of that keyboard.

"I don't know" records a miss with an empty answer. Check never takes a blank,
so at the typed stage an empty `user_answer` means exactly that.

## Sessions

A session is created lazily, on the first recorded attempt, so opening a module
and backing out leaves nothing behind. Attempts go through a promise chain in
`study.ts` rather than firing in parallel: the last answer of a module has to
reach the server before `endSession` does — otherwise it is refused and lost —
and the row order is what `MIN(id)` reads as "first try".
