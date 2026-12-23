# content/

One JSON file per lesson. Everything the app studies comes from here; the SQLite
database is derived from these files on every startup and holds no content of
its own.

Layout is by book, and file names are for humans only — ordering comes from the
`position` field, not the path:

```
content/
  ik-beginner1/L01.json
  ik-beginner2/L01.json
```

## Schema

```jsonc
{
  "schemaVersion": 3,                  // 2 still loads; 3 adds the optional skills tags
  "book": "Integrated Korean Beginning 1",
  "lesson": 1,
  "position": 1,                       // global order across ALL books, unique
  "title": "인사 — Greetings",
  "intro": "Greeting people and ...",  // English. Required. What this chapter is for.
  "allowExtra": ["은", "는"],           // tokens the lexicon lint should ignore
  "coverageExempt": [],                // vocab excused from the comprehension rule
  "vocab": [
    {
      "korean": "안녕하다",
      "english": ["to be well"],       // at least one gloss
      "pos": "adjective",              // see below; any non-empty string is accepted
      "speechLevel": "",               // deferential | polite | intimate | plain | "" 
      "irregular": null,               // "ㅂ" | "ㄷ" | "ㅅ" | "ㅎ" | "르" | "으" | "ㄹ" | null
      "notes": "",
      "say": {                         // optional: the entry as people say it, for a
        "korean": "안녕하세요.",         //   dictionary form nobody says (안녕하다)
        "english": "Hello."
      },
      "notAlone": false                // optional: true for a word never said by itself (씨)
    }
  ],
  "grammarPoints": [
    {
      "id": "g1-copula",
      "title": "N이에요/예요",
      "explanation": "...",
      "example": {                     // exactly one, both halves required
        "korean": "저는 학생이에요.",
        "english": "I am a student."
      }
    }
  ],
  "exercises": [
    {
      "kind": "fill_blank",            // fill_blank | matching | pick | sentence
      "grammarPoint": "g1-copula",     // must match a grammarPoints id in this file
      "prompt": "저는 학생___.",
      "answer": ["이에요"],             // every accepted answer, the one taught first
      "english": "I am a student.",    // optional, fill_blank only: the whole sentence
      "payload": {}                    // kind-specific extras, e.g. matching pairs
    }
  ],
  "passages": [
    {
      "korean": "...",
      "questions": [
        {
          "q": "...",
          "reference": "...",
          "grammarPoints": ["g1-copula"]  // which patterns this question elicits
        }
      ]
    }
  ]
}
```

## Parts of speech

`pos` is required but not validated — the parser takes any non-empty string,
because a closed list would have to be extended by every textbook. Lesson 1
uses the categories Integrated Korean itself uses, and later lessons should
match them rather than invent synonyms:

```
noun  pronoun  number  verb  adjective  adverb
particle  counter  copula  interjection  expression
```

## Rules the parser enforces

Parsing is strict, because these files are hand-written and a silently ignored
field means content that never appears in study:

- Unknown fields are rejected. (Caveat: JSON field matching is
  case-insensitive, so `speechlevel` still binds to `speechLevel`.)
- `position` must be unique across every file in every book.
- Type quotation marks and apostrophes straight. The app curls them.
- Vocab is unique per lesson by `korean`; exercises by `(kind, prompt)`;
  passages by `korean`. Duplicates would overwrite each other on load.
- `grammarPoint` on an exercise must name a `grammarPoints` id in the same file.
- A `pick` needs 2 to 4 different `payload.choices`. The first `answer` must be
  one of them, and no other choice may be an accepted answer too.
- A `sentence` needs every `answer` written as a sentence, no two alike but for
  their spacing, the first of at least two words. Each of its `payload.decoys` is
  one word that is in none of the answers, and there are eight tiles at most.
- `intro` is required and non-empty: it is what the chapter page opens with.
- Every grammar point needs exactly one `example`, with both `korean` and
  `english`. The field is an object, not a list — the grammar module shows one
  example and then starts drilling.
- Every `coverageExempt` entry must be a `korean` word this lesson teaches, so
  an exemption cannot outlive the word it was written for.
- Every passage question needs a `reference` answer — it is what the grader
  compares against, and it is never shown before answering.
- `grammarPoints` on a question must name ids declared in the same file.
- Text is normalized to Unicode NFC on load, so decomposed Hangul pasted from
  another tool is safe.

All problems in a file are reported at once, not one per run.

## The coverage rule

Comprehension is the chapter's integration test, so `korlearn lint` **fails**
(rather than warning) when a chapter teaches something its passages never
exercise:

- every vocab word must appear in some passage's text, question, or reference
  answer, in any inflected form;
- every grammar point must be named in some question's `grammarPoints`.

Coverage is computed across the chapter's whole passage set, not per passage —
a typical lesson has more vocabulary than one natural passage can carry, so
expect to write two or three. Naming a grammar point is authoring intent, not
proof: nothing can force an answer to use the pattern, and the grader's rubric
is what notices when one dodges it.

`coverageExempt` excuses a word from the rule. Keep the list short enough to
read. In practice the exemptions are of one kind: entries that never appear as
a standalone token in running text — bare numerals, counters, and particles.

## Fill-in sentences

Once a `fill_blank` is answered the app shows the whole sentence, plays it, and
gives its `english`. So write the prompt as a sentence with one blank (`___`),
and put anything that is not part of it in round brackets, as in "케빈___ 미국
사람이에요. (topic)": what is in brackets is shown and never said. Without
`english` the rest still works.

After a miss on 은/는, 이/가, 을/를, 이에요/예요, 과/와 or 으로/로 the app also says why,
from the syllable right before the blank ("사람 ends in a consonant (ㅁ), so
이에요."). Nothing has to be written for that. It says nothing where it cannot
tell, as after a word in Latin letters.

## Sentences

A `sentence` is given in English and put into Korean:

```jsonc
{
  "kind": "sentence", "grammarPoint": "g1-1-equation",
  "prompt": "Mei is a college student.",
  "payload": { "decoys": ["씨은", "대학생예요"] },          // optional
  "answer": ["메이 씨는 대학생이에요.", "메이는 대학생이에요."]
}
```

The first `answer` is the one the lesson teaches: it is shown, played, and cut at its
spaces into tiles. The rest is **everything else a fair teacher would take**, since
whatever is missing is marked wrong: a name with and without 씨, 저는 left out where
one would, 전 for 저는, 네/예, 아니요/아뇨, 아니에요/아녜요, 한국인 for 한국 사람. Leave
out what only differs in spacing or punctuation, which is not looked at, and never
list a wrong 이에요/예요. Only the first answer and the decoys have to use words
taught by then.

A decoy is best a word of the sentence in the wrong shape (대학생예요 beside
대학생이에요), or the word that would say something else (네 for 아니요). It must not
make another right sentence: 메이가 beside 메이는 does.

Give a pattern three. All but the last are asked as tiles after its other exercises,
and the last is written whole at the end of the run, so it needs no decoys. All of
them come back whole in practice and review.

`korlearn lint` fails on what it can tell is missing: 아뇨, 예, 아녜요 or 전 beside its
twin, a name without its 씨, and a decoy that is the same noun under another right
particle. It cannot tell whether 저는 may be left out, or which other words would do.

## What is said out loud

"Listen and repeat" opens on the words that have a `say` (three at most), goes on
with each grammar point's example, and fills up with words. It leaves out what
nobody says by itself: anything whose `pos` is particle, ending, suffix, prefix,
counter or number, and any word marked `notAlone`. The word list shows a `say`
under its word. Adding or changing one keeps the word's id and its history.

## Editing content

Restart the binary. Rows are matched on their natural keys and updated in place,
so ids — and the attempt history pointing at them — survive edits. Content
deleted from a file is marked retired rather than removed: it disappears from
study, but its history stays. Putting it back revives the original row.

Changing a word's `korean` text counts as deleting one entry and adding another,
since that field is its identity. Fix typos early.

## Skill maps

A file named `skills.json` anywhere in a content tree is a skill map, not a
lesson. It declares what the curriculum teaches as a dependency graph:

```jsonc
{
  "schemaVersion": 1,
  "book": "Integrated Korean Intermediate 1",   // default for skills that name a lesson
  "skills": [
    { "id": "form-eo-a", "kind": "form", "title": "어/아 form" },          // no lesson: cross-lesson
    { "id": "i1-l2-eodo-doeda", "kind": "grammar", "title": "~어/아도 되다",
      "lesson": 2, "requires": ["form-eo-a"], "source": "WB p28 I" },
    { "id": "i1-l2-v-colors", "kind": "vocab", "title": "Colors",
      "lesson": 2, "words": ["흰색", "검정색"] }
  ]
}
```

`kind` is `grammar`, `form`, `vocab` or `listening`. Items opt in with a
`skills` list (on vocab, exercises and passage questions), primary skill first:

```jsonc
{ "kind": "fill_blank", "grammarPoint": "i1-l2-eodo-doeda",
  "skills": ["i1-l2-eodo-doeda", "form-eo-a"],
  "prompt": "커피를 ___?  (마시다 + ~어/아도 되다)", "answer": ["마셔도 돼요"] }
```

A grammar point whose id is a skill id tags its exercises without being
listed, and a vocab skill tags every word in its `words`. Everything is checked
on load and by `korlearn lint`: ids exist, no cycles, nothing requires a skill
taught later, and no item is tagged with a skill from a later lesson.

## Private content packs

Book text that cannot be published (vocabulary lists, workbook sentences,
dialogue transcripts) lives outside this repository and is loaded alongside it:

```
korlearn -content content -content ../korlearn-content
korlearn lint content ../korlearn-content
```

Positions are global across every directory, so a collision between the two is
still an error.

When a lesson has no written source and its content is inferred (for example
from the course audio alone), say so in the lesson `intro` and start every
`source` with "Inferred from", so a learner or teacher can tell it apart from
content taken from the book.

## Figures

A lesson may add `figures`: visual references shown on the chapter page. Kinds:
`letters` (a grid of letters or syllables with sounds), `table`, `scene` (labelled
boxes on a plan; `kind: object` draws a small dark tag, `label: top` puts a
container's label at its top), `tree` (people by generation, with couples and
children), and `timeline`. An exercise answered from a figure sets
`payload.figure` to its id; a listening item sets `payload.speak` to the Korean
to play. Every Korean string in a figure is clickable to hear it.

## Pick exercises and letters by ear

A `pick` is answered by choosing, and counts as recognition like multiple choice:

```jsonc
{ "kind": "pick", "grammarPoint": "hg-basic-vowels", "prompt": "어 or 오?", "answer": ["어"],
  "payload": { "choices": ["어", "오"], "speak": "어" } }
```

With `payload.speak` it is asked by ear, in the "Letters by ear" step and nowhere
else in the lesson; without, it is asked in the grammar step. A lesson has that
step as soon as it has one such exercise. The lesson's first figure should be the
chart of its sounds. If it is of kind `letters`, each row is shown right before the
first pair with a letter from it, so keep the pairs of a row together; any other
kind is shown whole at the start. Exercises are asked in file order: put the easy
pairs first, and move the right answer around.

When the sound is one of the choices the screen asks "Which one do you hear?"
and the prompt only names the exercise, in lists of what was missed. Never offer
two choices that sound the same. At the end of a syllable there are only seven
sounds (낫, 낮 and 낱 are one), and today's Seoul speech does not keep ㅐ/ㅔ or
ㅚ/ㅙ/ㅞ apart. `internal/seed/ear_test.go` checks this for the public lessons.
The vocabulary lint skips them: they are sounds to compare, not words to know.

## Hangul

`content/hangul/` holds three lessons on reading Hangul (positions 1–3). They are
written for korLearn, not taken from a textbook, so they live here. Beginning 1
starts at position 11.
