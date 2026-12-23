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
  ear.ts            letters by ear: which rows of the chart come when, what is still missed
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
  sounds.ts         how a word is said, written out in Hangul
  taught.tsx        the words and letters taught by the lesson a run is of
  tiles.ts          a word cut into syllables or letters to put back together
  hangul.ts         syllables from keys, and back
  koreanKeys.ts     whether our Korean keys are on in this browser, and whether they were used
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
/                            Today: what is due, then the next step of the lesson
/review                      what is due, words and patterns; ?short for at most eight
/lessons                     the lessons, by book, and how far each is done
/progress                    what you can do now, what to fix next, days practiced
/skills                      every pattern and word set by lesson, and why each stands where it does
/chapters/:id                one lesson: its steps, then its charts to look things up in
/chapters/:id/words          the word list (reference, records nothing)
/chapters/:id/listen         hear a sound and pick it out (Hangul lessons)
/chapters/:id/flashcards     flip, in whichever direction you choose; beside the steps, not one of them
/chapters/:id/learn          in small sets: meet, pick, build from tiles, then type
/chapters/:id/grammar        per point: example, then matching and picking, then fill-in-blank
/chapters/:id/speak          hear it, say it from memory, compare, mark yourself
/chapters/:id/comprehension  passage, typed answers, graded by the local model
```

Both background services are optional and degrade rather than block. The app
asks `/api/health` once up front. With no Ollama running, comprehension falls
back to marking your own answer against the model answer and says so once. With
no TTS sidecar and no cached audio, play buttons are not shown at all, unless
the browser has a Korean voice of its own. Some cached audio is enough for the
buttons and not for what is all sound: listening drills, and the two modules marked
`needsVoice` in `modules.ts`, wait until the clip of every drill is there (`listening`
in `useSpeech`). Until then the drills are left out, and the modules say why and are
not offered as the next step. A browser may take up to a second to list its voices.
Until then `useUpNext` leaves out what depends on it, and Today keeps the room, so no
step is offered and then swapped for another.

The built files in `/assets` are sent gzipped to browsers that take it and kept
by them for good, since their names change with every build; `index.html` is never
kept. See `internal/api/static.go` and `gzip.go`.

## Recording

`recorder.ts` holds the microphone for one take: until the button is pressed
again, the voice stops, or eight seconds pass. The clip is a `Blob` that
`SpeakPage.tsx` plays back and lets go of when the item changes. Nothing sends
or stores it, and it must stay that way: the screen says so. Browsers offer the
microphone only on `localhost` or over https, so on a LAN address, as after a
refusal, the page asks you to say it aloud and compare from memory.

To add a step, add it to `modules.ts`, which also puts patterns before the words
in a lesson that teaches the letters, and give its route a screen in `main.tsx`.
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
and ㄱ or ㅋ are what there is to learn. A plain letter typed twice for a doubled
one, 압바 for 아빠, is: what was missing is the key, so it says to press Shift. A missing or extra letter is one only when
the answer is a word (`words` given to `TypedAnswer`): in a grammar question it
may be the very thing asked.

What is recorded is one attempt, holding what was typed first, as a miss. So the
first try stays in the history as it was, scores stay the share of first tries
that were right, and every count on screen agrees with them. The second go itself
is not stored. The word then comes back once more, in Learn and in a review, to be
typed right by itself, which is also what lets it into spaced review.

## What a miss says

`explainMistake` says the most telling thing it can be sure of: that what was
typed is another word that has been taught ("사 means four."), that it is the word
as it sounds ("It's spelled 학생."), and only then which letter is off. The second
rests on `sounds.ts`, the pronunciation rules that always hold. Where a spelling
does not say how it is read, as in 맛없다, 서울역 or 담다, it gives no answer and the letters are
compared instead. "한국어 is said [___]" asks for the sound itself, so without
`words` an answer that is written as it sounds is never taken for a spelling.

## What has been taught

`TaughtUpTo` in `taught.tsx` works it out once for a whole run: the words, and the
letters. A module gives its lesson; review and practice go by the furthest lesson
reached. Letters are read out of the charts, pattern titles and words of the
lessons that teach them (`teachesLetters` in `modules.ts`), and until all of them
have been, the rest are faint on our keyboard and are not offered as tiles. In any
other lesson every letter counts as known.

Until something has been typed right in this browser, a line under the field says
how a block is typed. Until a letter that takes Shift has, it says how one of those
is, where the answer has one.

## After an answer

`Verdict.tsx` shows how every typed answer went. A filled blank fills in where it
stands in the prompt, and if that makes a Korean sentence, the sentence is what is
played and translated, with what was written and one reason under it.
`particleReason` in `sentence.ts` is the only place that explains a particle, and
it would rather say nothing than guess. Any other answer is lined up letter by
letter with what was written. After a miss the answer plays by itself.

A miss on "단어 is said [___]" gets its rule from `soundReason`: `sounds.ts` says what
changed on the way from the spelling to the sound, and only when that is one thing
and the lesson's own answer agrees.

The server's `-prewarm` fills blanks the same way, so `fillIn`, `spokenText` and
`spokenReference` each have a twin in `cmd/korlearn/main.go` to keep in step.

A listening question whose sound will not play can be skipped. That records
nothing, where "I don't know" would be a miss.

In Reading, an answer that is the model answer is simply right (`isReference` in
`answers.ts`; a list of words in any order). Everything else goes to the grader,
or to the learner when there is none. One grading that fails may be the model
still loading, so the next answer is sent again; after two in a row the rest of the
run is marked by hand.

## Exercises

`Ask` puts every kind of exercise, for a lesson's patterns, practice and review
alike, and says at which stage it was answered.

What is missed in Patterns, in practice, in a review or in letters by ear joins
the end of its run as the same item again (`Turn` and `turnAfter` in `place.ts`),
twice at most, or once in a review. It is asked the same way, so it is a repeat of
the same step and no score changes. `firstTries` is what the finish screen counts
and lists.

## Sentences

A `sentence` is its English to be put into Korean. After a pattern's other
exercises its sentences are put together from word tiles (`SentenceTiles`), and the
last of them is kept for the end of the run, where it is written whole. In practice
and review it always is.

A sentence is compared by its words (`matchSentence` in `mistakes.ts`):
punctuation is not looked at, and a slip in the spacing is right with a word about
it. After a miss it is set beside the nearest of the accepted ones, and
`sentenceReasons` names the rules that were broken, two at most. It is played either way.

`Tiles` and `SentenceTiles` are two lines over the same `TileForm`, which has the
tiles, the keys, Check and the verdict.

## Learn

The words come in the lesson's order, in even sets of at most eight. A set is
first met, one word at a time: how it looks, sounds and what it means. Nothing is
asked and nothing recorded. Then its words are asked, mixed, until each has been
typed right, and only then does the next set begin. The checkpoint between two
sets shows what was missed and is a place to stop: "Stop here for now" leaves the
run at the start of the next set.

A word goes up three rungs: pick its meaning (`mc`), build it from tiles
(`tiles`), type it (`typed`). A miss is asked again on the same rung three
questions later, and a second miss in a row goes one rung down. With fewer than
two questions left in the set, words already learned are typed again first, or
the answer would only be copied from a moment ago; those repeats are not first
tries, so no score or count moves. Entries that are not plain Hangul, or only
list halves such as 은/는, have no tiles. A word typed right in any earlier run
(`typedBefore`) is not introduced again and goes straight from picking to
typing, so going over a lesson again stays short, but it gets tiles after two
misses.

A word with a `say` goes up a second time as it is said: once 안녕하다 has been
typed, "Hello." asks for 안녕하세요, built and then typed. The word is learned after
that. It is recorded as more tries at the same word, so it is practice on top and
no part of the score.

A tile is a syllable. (A sentence is built from whole words; see Sentences.) In a lesson that teaches the letters, and for a word of one
syllable, it is a letter instead, cut as it is typed: 왜 is ㅇ, ㅗ, ㅐ, and the
block is put together as they come in. Beside the word's own there are a few
look-alikes that have been taught, never ones that would spell another right
answer or anything in `KEPT_OUT`. Wrong meanings come from words already met, since
one never seen gives itself away.

`climb` and `nextSet` in `place.ts` are the whole of it. A place saved before the
words came in sets is still read: see `restoreLadder`. The place is kept from the
first word met on.

## Sessions

A session is created lazily, on the first recorded attempt or the first thing kept
without one (the first of two sentences in listen and repeat, the first word met in
Learn), so opening a module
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
  due, so it is picked up with `/api/review?words=&exercises=`.
- When the shape of a place changes, either its restore function still reads the
  old one, as `restoreLadder` does, or `VERSION` in `place.ts` is raised and runs
  saved before then start fresh.
- Only the newest session of a module is offered, and only within two weeks of
  its last answer. "Start over", offered until the next step is taken and asked
  once more in place, clears the place and leaves the session open:
  its answers count toward skills and weak spots, but part of a run gets no
  score.
- Answers the server could not take are held and tried again, ever more slowly. One
  it has not replied to for four seconds is reported the same way, and the browser
  asks before closing. Once held answers land, the figures on screen are read again.
  Opening a run or Today sends them at once and waits for them, so it goes on
  after the last of them.
- What was missed joins the end of the line as the same item again (`Turn` in
  `place.ts`). Counts are of items, not questions, so the end never moves away.
- A closing page hands over all it has at once, in no order. Each place says which
  one it is (`by` and `n`), and the server never puts an older one over a newer.
  While the first answer waits for its session, the browser asks before closing.
- An answer is sent with a key, so one whose reply was lost is kept once.
