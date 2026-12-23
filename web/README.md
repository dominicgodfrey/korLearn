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
  modules.ts        the steps of a lesson, in order, and their addresses
  lesson.ts         a lesson's title, what is left in it, and what comes next
  today.ts          what one sitting holds, in a sentence
  sayable.ts        what listen and repeat has you say, and what is recorded
  recorder.ts       one take from the microphone, kept in memory
  audio.ts          every sound the app makes, one at a time
  place.ts          where a run stands, and picking it up in a changed lesson
  writer.ts         sends one run's answers and places, in order
  skillUi.ts        how a skill is going, in words, and what it hangs together with
  study.ts          the hooks a run is built on: useRun, useLine, usePickup
  answers.ts        whether a typed answer is right
  sentence.ts       a filled blank as a whole sentence, and why its particle is that one
  mistakes.ts       what is different when it is nearly right, and what is a slip
  tiles.ts          a word cut into syllables to put back together
  hangul.ts         syllables from keys, and back
  koreanKeys.ts     whether our Korean keys are on in this browser
  components/       shared shell
  pages/            one file per route
```

`api.ts` types are hand-written rather than generated. The surface is small,
and a generator is a build step to maintain for a handful of shapes; if they
drift, `tsc` catches it at the call site.

## What exists

Today, the lessons, review, and every step listed in `modules.ts`. Conversation
has no screen yet, so it is not listed.

```
/                            Today: the words due, then the next step of the lesson
/review                      those words, typed; ?short for at most eight
/lessons                     the lessons, by book, and how far each is done
/progress                    what you can do now, what to fix next, days practiced
/skills                      every pattern and word set by lesson, and why each stands where it does
/chapters/:id                one lesson: its steps, then its charts to look things up in
/chapters/:id/words          the word list (reference, records nothing)
/chapters/:id/listen         hear a sound and pick it out (Hangul lessons)
/chapters/:id/flashcards     flip, in whichever direction you choose
/chapters/:id/learn          pick, build from tiles, then type, until every word sticks
/chapters/:id/grammar        per point: example, then matching and picking, then fill-in-blank
/chapters/:id/speak          hear it, say it from memory, compare, mark yourself
/chapters/:id/comprehension  passage, typed answers, graded by the local model
```

Both background services are optional and degrade rather than block. The app
asks `/api/health` once up front. With no Ollama running, comprehension falls
back to marking your own answer against the model answer and says so once. With
no TTS sidecar and no cached audio, play buttons are not shown at all, unless
the browser has a Korean voice of its own. The two modules that are all sound
(`needsVoice` in `modules.ts`) then say so and are not offered as the next step.

## Recording

`recorder.ts` holds the microphone for one take: until the button is pressed
again, the voice stops, or eight seconds pass. The clip is a `Blob` that
`SpeakPage.tsx` plays back and lets go of when the item changes. Nothing sends
or stores it, and it must stay that way: the screen says so. Browsers offer the
microphone only on `localhost` or over https, so on a LAN address, as after a
refusal, the page asks you to say it aloud and compare from memory.

To add a step, add it to `modules.ts` and give its route a screen in `main.tsx`.
The lesson page, Today and the finish screens follow. `useUpNext` in `study.ts` is
how a screen asks what comes next; none works it out for itself.

## Typing Korean

Every written answer goes in `useKoreanField` (`components/KoreanField.tsx`),
which hands back the field, the keys and the switch for the screen to set out.
Our Korean keys start on everywhere: a page can't ask a device whether it has a
Korean keyboard, and a beginner's mostly has none. On a computer a key then
types the Hangul at its place on the standard Korean layout, whatever the
computer is set to, and the keyboard under the field shows which. On a phone our
keys sit under Check, and the phone's own keyboard is kept down. "Use my
keyboard" switches to the device's own, and the choice is remembered. Ours also
turn off the moment the device's own input method composes anything, so nothing
is typed twice.

"I don't know" records a miss with an empty answer. Check never takes a blank,
so at the typed stage an empty `user_answer` means exactly that.

## Slips

A typed answer that is wrong by one key is not called wrong at once. `slipOf` in
`mistakes.ts` says what kind of thing is off (a letter missing, one too many, one
in the wrong syllable, or the spacing), and there is one more go with the text
still in the field. One letter in place of another is never a slip, since ㅐ or ㅔ
and ㄱ or ㅋ are what there is to learn. A missing or extra letter is one only when
the answer is a word (`words` given to `TypedAnswer`): in a grammar question it
may be the very thing asked.

What is recorded is one attempt, holding what was typed first, as a miss. So the
first try stays in the history as it was, scores stay the share of first tries
that were right, and every count on screen agrees with them. What the second go
saves is being asked again: Learn moves the word up, and the checkpoint lists it
as fixed. The second go itself is not stored.

## After an answer

`Verdict.tsx` shows how every typed answer went. A filled blank fills in where it
stands in the prompt, and if that makes a Korean sentence, the sentence is what is
played and translated, with what was written and one reason under it.
`particleReason` in `sentence.ts` is the only place that explains a particle, and
it would rather say nothing than guess. Any other answer is lined up letter by
letter with what was written. After a miss the answer plays by itself.

The server's `-prewarm` fills blanks the same way, so `fillIn`, `spokenText` and
`spokenReference` each have a twin in `cmd/korlearn/main.go` to keep in step.

A listening question whose sound will not play can be skipped. That records
nothing, where "I don't know" would be a miss.

In Reading, an answer that is the model answer is simply right (`isReference` in
`answers.ts`; a list of words in any order). Everything else goes to the grader,
or to the learner when there is none.

## Learn

A word goes up three rungs: pick its meaning (`mc`), build it from syllable tiles
(`tiles`), type it (`typed`). A miss goes one rung down. Words of one syllable,
and entries that are not plain Hangul, have no tiles. A word typed right in any
earlier run (`typedBefore`) goes straight from picking to typing, so going over a
lesson again stays short, but it gets tiles after a miss. Tiles are the word's
own syllables and two to four look-alikes from words already taught, never ones
that would spell another right answer.

## Sessions

A session is created lazily, on the first recorded attempt, so opening a module
and backing out leaves nothing behind. Attempts go through a queue in
`writer.ts` rather than firing in parallel: the last answer of a module has to
reach the server before `endSession` does — otherwise it is refused and lost —
and the row order decides which try at a step was the first. Scores and accuracy
are over first tries, one per stage of an item in a session; the server's
`first_tries` and `item_results` views define both, and no screen works out its
own.

Every run can be left and picked up at the same question, in any browser. Its
place is sent in the same request as the answer that leads to it, and the server
saves both or neither, so a question already answered is not asked again. Moves
that answer nothing (past a grammar pattern, or a checkpoint) are saved by
themselves. `useLine` does this for a module that goes down a list, `useRun` for
one with its own shape, as Learn has.

- A place holds ids and results, never wording. Opened in a lesson that has
  changed since, it drops what is gone and adds what is new at the end.
- A review also keeps the words it has already asked, though they are no longer
  due, so it is picked up with `/api/review?words=`.
- Change the shape of a place and raise `VERSION` in `place.ts`; runs saved
  before then start fresh.
- Only the newest session of a module is offered, and only within two weeks of
  its last answer. "Start over" clears the place and leaves the session open:
  its answers count toward skills and weak spots, but part of a run gets no
  score.
- An answer is sent with a key, so one whose reply was lost is kept once.
