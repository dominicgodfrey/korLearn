import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";

import { spokenText } from "../answers";
import { api, isNotFound, type VocabItem } from "../api";
import { SpeakButton } from "../components/Module";
import {
  BackLink,
  ErrorBox,
  isChapterId,
  Loading,
  Mixed,
  NotFound,
  Page,
} from "../components/Page";

/**
 * The lesson's words to look over. Reference, not a drill: nothing here is
 * recorded, because reading a list is not evidence of knowing anything. Hiding
 * the meanings makes it a quick self-test all the same.
 */
export function VocabListPage() {
  const chapterId = Number(useParams().id);
  const valid = isChapterId(chapterId);
  const { data, error } = useQuery({
    queryKey: ["vocab", chapterId],
    queryFn: () => api.vocab(chapterId),
    enabled: valid,
  });
  const [hidden, setHidden] = useState(false);

  if (!valid || isNotFound(error)) {
    return (
      <Page>
        <NotFound what="lesson" />
      </Page>
    );
  }
  return (
    <Page title="Word list">
      <p className="text-quiet">
        <BackLink to={`/chapters/${chapterId}`}>Lesson</BackLink>
      </p>
      <h1 className="mt-1 text-4xl font-semibold tracking-tight">Word list</h1>
      {!data ? (
        <div className="mt-6">
          {error ? (
            <ErrorBox error={error} title="This lesson couldn’t be loaded" />
          ) : (
            <Loading />
          )}
        </div>
      ) : data.length === 0 ? (
        <p className="mt-3 text-quiet">This lesson has no vocabulary yet.</p>
      ) : (
        <>
          <button
            type="button"
            role="switch"
            aria-checked={hidden}
            onClick={() => setHidden(!hidden)}
            className="group mt-4 flex min-h-[3.25rem] items-center justify-between gap-4 border-b border-line"
          >
            Hide the meanings
            <span
              aria-hidden="true"
              className="flex h-6 w-10 items-center rounded-full border-[1.5px] border-edge px-[3px] transition-colors group-aria-checked:border-ink group-aria-checked:bg-ink"
            >
              <span className="h-[15px] w-[15px] rounded-full bg-edge transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-paper" />
            </span>
          </button>
          <ul>
            {data.map((v) => (
              // Keyed on the switch too, so turning it on again hides them all.
              <WordRow key={`${v.id}:${hidden}`} word={v} hidden={hidden} />
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}

/** What there is to add to a word: not its note, if that only gives how it is said. */
function extra({ irregular, notes, say }: VocabItem): string {
  const said = say && notes.includes(say.korean.replace(/[.?!]+$/, ""));
  return [irregular && `${irregular} irregular`, !said && notes].filter(Boolean).join(". ");
}

const takeFocus = (el: HTMLElement | null) => el?.focus();

function WordRow({ word: v, hidden }: { word: VocabItem; hidden: boolean }) {
  const [shown, setShown] = useState(!hidden);
  return (
    <li className="grid min-h-[3.75rem] grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_2.75rem] items-center gap-2 border-b border-line py-2">
      <span lang="ko" className="text-[1.375rem] font-medium leading-snug">
        {v.korean}
      </span>
      {shown ? (
        // Pressed open, it takes the focus its button had.
        <span
          ref={hidden ? takeFocus : undefined}
          tabIndex={hidden ? -1 : undefined}
          className="outline-none"
        >
          {v.english.join(", ")}
          {extra(v) && (
            <span className="block text-sm text-quiet">
              <Mixed>{extra(v)}</Mixed>
            </span>
          )}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setShown(true)}
          className="group flex min-h-11 items-center"
        >
          <span className="block h-2.5 w-20 rounded-[3px] bg-bar group-hover:bg-edge" />
          <span className="sr-only">
            Show the meaning of <span lang="ko">{v.korean}</span>
          </span>
        </button>
      )}
      <span className="flex justify-center">
        <SpeakButton text={spokenText(v.korean)} />
      </span>
      {v.say && (
        <>
          <span className="text-sm text-quiet">
            People say{" "}
            <span lang="ko" className="block text-lg text-ink">
              {v.say.korean}
            </span>
          </span>
          <span className="self-end leading-7">{shown && v.say.english}</span>
          <span className="flex justify-center self-end">
            <SpeakButton text={v.say.korean} />
          </span>
        </>
      )}
    </li>
  );
}
