import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { api, isNotFound, type ChapterDetail, type ModuleProgress } from "../api";
import { Sparkline } from "../components/Charts";
import { Figure } from "../components/Figure";
import { LessonSkills } from "../components/LessonSkills";
import { canOffer, MODULE_ROUTES, useSpeech } from "../components/Module";
import { DocTitle, ErrorBox, isChapterId, Loading, Mixed, NotFound, Page } from "../components/Page";
import { listed, type ModuleSpec } from "../modules";
import type { Progress } from "../place";
import { useLessonPlaces } from "../study";

export function ChapterPage() {
  const { id } = useParams();
  const chapterID = Number(id);
  const valid = isChapterId(chapterID);

  const chapter = useQuery({
    queryKey: ["chapter", chapterID],
    queryFn: () => api.chapter(chapterID),
    enabled: valid,
  });

  const lexicon = useQuery({
    queryKey: ["lexicon", chapterID],
    queryFn: () => api.lexicon(chapterID),
    enabled: valid,
  });

  const speech = useSpeech();

  const trend = useQuery({
    queryKey: ["trend", chapterID],
    queryFn: () => api.chapterTrend(chapterID),
    enabled: valid,
  });

  const places = useLessonPlaces(chapterID, valid);

  // An id that is not a number never reaches the server, so it has to be
  // caught here or it would sit on "Loading chapter…" forever.
  if (!valid || isNotFound(chapter.error)) {
    return (
      <Page>
        <NotFound what="lesson" />
      </Page>
    );
  }
  if (chapter.isPending) {
    return (
      <Page title="">
        <Loading what="lesson" />
      </Page>
    );
  }
  if (!chapter.data) {
    return (
      <Page title="Something went wrong">
        <ErrorBox error={chapter.error} title="This lesson couldn't be loaded" />
      </Page>
    );
  }

  const c = chapter.data;
  const byMode = new Map(c.progress.map((p) => [p.mode, p]));
  // The first module not yet done that can actually be opened. One with no
  // screen yet (conversation) is never suggested.
  const next = listed(c.counts).find(
    (m) => canOffer(m, c.counts, speech) && (byMode.get(m.mode)?.sessions ?? 0) === 0,
  );

  // Words carried forward from earlier chapters. Shown because it is the one
  // rule the whole app is built around, and a number on screen is how you
  // notice when it is wrong. Nothing to say in the first chapter.
  const carried = lexicon.data
    ? lexicon.data.words.filter((w) => w.chapterPosition < c.position).length
    : 0;

  return (
    <Page>
      <DocTitle page={c.title} />
      <p className="text-sm text-quiet">
        {c.book} · Lesson {c.lessonNo}
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">
        <Mixed>{c.title}</Mixed>
      </h1>

      {c.intro && (
        <p className="mt-4 leading-relaxed text-ink">
          <Mixed>{c.intro}</Mixed>
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-quiet">
        <span>{count(c.counts.vocab, "word")}</span>
        <span>{count(c.counts.grammar, "grammar point")}</span>
        <span>{count(c.counts.exercises, "exercise")}</span>
        <span>{count(c.counts.passages, "passage")}</span>
        {carried > 0 && <span>{count(carried, "word")} carried forward</span>}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4">
        {c.counts.vocab > 0 && (
          <Link
            to={`/chapters/${c.id}/words`}
            className="text-sm text-quiet underline decoration-bar underline-offset-4 hover:decoration-ink"
          >
            Word list <span aria-hidden="true">→</span>
          </Link>
        )}
        {trend.data && trend.data.length > 1 && (
          <span className="ml-auto flex items-center gap-2 text-sm text-quiet">
            <Sparkline points={trend.data} />
            {trend.data.length} sessions
          </span>
        )}
      </div>

      {c.figures.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-quiet">
            Reference
          </h2>
          <div className="space-y-4">
            {c.figures.map((f) => (
              <Figure key={f.id} figure={f} />
            ))}
          </div>
          {speech.known && speech.available && (
            <p className="mt-2 text-xs text-quiet">
              Click a Korean word or syllable to hear it.
            </p>
          )}
        </section>
      )}

      <LessonSkills chapterId={c.id} />

      <div className="mt-8 mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-quiet">
          Modules
        </h2>
        {next && (
          <p className="text-sm text-quiet">
            Suggested next: <span className="text-ink">{next.name}</span>
          </p>
        )}
      </div>

      <ul className="space-y-2">
        {listed(c.counts).map((m, i) => (
          <ModuleTile
            key={m.mode}
            spec={m}
            step={i + 1}
            silent={m.needsVoice === true && speech.known && !speech.available}
            chapter={c}
            progress={byMode.get(m.mode)}
            left={places?.get(m.mode)}
            suggested={m.mode === next?.mode}
          />
        ))}
      </ul>

      <p className="mt-6 text-sm text-quiet">
        The order above is the recommended path, not a lock. Any module can be started at any
        time.
      </p>
    </Page>
  );
}

/** "1 passage" / "2 passages". Every noun on this page pluralises with -s. */
function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function ModuleTile({
  spec,
  step,
  silent,
  chapter,
  progress,
  left,
  suggested,
}: {
  spec: ModuleSpec;
  /** Its place in this lesson's list. */
  step: number;
  /** It is all sound, and nothing here can speak Korean. */
  silent: boolean;
  chapter: ChapterDetail;
  progress: ModuleProgress | undefined;
  /** How far a run was left, when opening the module picks it up. */
  left: Progress | undefined;
  suggested: boolean;
}) {
  const route = MODULE_ROUTES[spec.mode];
  const available = spec.requires(chapter.counts);
  const done = (progress?.sessions ?? 0) > 0;
  const playable = available && route !== undefined && !silent;

  // A clean run: some completed session of this module got every item right
  // first try. Compared with a tolerance rather than to 1 exactly, because the
  // score is an average of floats and equality on those is a trap waiting for
  // the first chapter whose item count does not divide cleanly.
  const perfect = (progress?.bestScore ?? 0) >= 0.9995;

  const body = (
    <>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {perfect ? (
          <span className="text-sm text-good">
            <span aria-hidden="true">✓</span>
            <span className="sr-only">Step {step}, completed perfectly:</span>
          </span>
        ) : (
          <span className="text-xs tabular-nums text-quiet">
            {step}
          </span>
        )}
        <span
          className={
            playable ? "font-medium" : "font-medium text-quiet"
          }
        >
          {spec.name}
        </span>
        {done && (
          <span
            className={
              perfect
                ? "text-xs font-medium text-good"
                : "text-xs text-quiet"
            }
          >
            {perfect
              ? "100%, clean run"
              : progress?.bestScore == null
                ? // Finished without answering anything: there is no score to
                  // report, and "best 0%" would be a lie about a blank run.
                  "Done"
                : `Done · best ${Math.round(progress.bestScore * 100)}%`}
          </span>
        )}
        {playable && left && (
          <span className="ml-auto shrink-0 text-xs font-medium tabular-nums text-ink">
            {/* Learn counts only words typed right, so its first pass is at 0. */}
            Continue{left.done > 0 && `, ${left.done} of ${left.total}`}
          </span>
        )}
        {!playable && (
          <span className="ml-auto shrink-0 text-xs text-quiet">
            {route === undefined ? "Coming soon" : silent ? "No Korean voice right now" : spec.missing}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-quiet">{spec.summary}</p>
    </>
  );

  // Tiles you can't open are drawn dashed and flat instead of faded, so their
  // text keeps its contrast.
  const shell = [
    "block rounded-lg border px-4 py-3",
    !playable
      ? "border-dashed border-line"
      : perfect
        ? "border-good bg-good-soft transition-colors hover:border-good"
        : suggested
          ? "border-edge bg-paper transition-colors hover:border-ink"
          : "border-line bg-paper transition-colors hover:border-edge",
  ].join(" ");

  return (
    <li>
      {playable ? (
        <Link to={`/chapters/${chapter.id}/${route}`} className={shell}>
          {body}
        </Link>
      ) : (
        <div className={shell}>{body}</div>
      )}
    </li>
  );
}
