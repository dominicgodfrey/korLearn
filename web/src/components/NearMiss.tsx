import type { Mistake, Piece } from "../mistakes";
import { Mixed } from "./Page";

/**
 * A wrong answer set under the right one, syllable by syllable, with only what
 * differs marked. Marked by weight and an underline, so it reads without
 * colour.
 */
export function NearMiss({ mistake }: { mistake: Mistake }) {
  const reason = mistake.reasons.join("; ");
  return (
    <div className="mt-3 text-stone-800 dark:text-stone-200">
      <dl aria-hidden="true" className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
        <Line name="You wrote" pieces={mistake.typed} beside={mistake.answer} mark="border-red-600 dark:border-red-400" />
        <Line name="Answer" pieces={mistake.answer} beside={mistake.typed} mark="border-green-600 dark:border-green-400" />
      </dl>
      {/* Two lines of loose syllables are nothing to listen to. */}
      <p className="sr-only">
        You wrote <span lang="ko">{mistake.typed.map((p) => p.text).join("")}</span>
        {reason && "."}
      </p>
      {reason && (
        <p className="mt-2 text-sm first-letter:uppercase">
          <Mixed>{reason}</Mixed>
        </p>
      )}
    </div>
  );
}

function Line({
  name,
  pieces,
  beside,
  mark,
}: {
  name: string;
  pieces: Piece[];
  /** The other line, piece for piece. */
  beside: Piece[];
  mark: string;
}) {
  return (
    <>
      <dt className="text-sm text-stone-500 dark:text-stone-400">{name}</dt>
      <dd lang="ko" className="text-xl">
        {pieces.map(({ text, same }, i) => {
          if (same) {
            return (
              <span key={i} className={text === " " ? "inline-block w-[0.4em]" : syllable}>
                {text}
              </span>
            );
          }
          if (text === " ") {
            // A space drawn, since the space itself is what to see.
            return <span key={i} className={`mx-0.5 inline-block h-1.5 w-[0.6em] border-2 border-t-0 ${mark}`} />;
          }
          if (text === "") {
            // Room left for a syllable the other line has.
            return beside[i]!.text === " " ? null : (
              <span key={i} className={`mx-0.5 inline-block w-[0.9em] border-b-2 border-dashed ${mark}`} />
            );
          }
          return (
            <span key={i} className={`${syllable} border-b-2 font-bold ${mark}`}>
              {text}
            </span>
          );
        })}
      </dd>
    </>
  );
}

/** One width for every syllable, so the two lines match up. */
const syllable = "inline-block min-w-[1em] text-center";
