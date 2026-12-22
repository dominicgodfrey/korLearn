import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";

import { api } from "../api";
import { ModuleFrame, SpeakButton } from "../components/Module";
import { BackLink, DocTitle, isChapterId, Mixed } from "../components/Page";

/**
 * The chapter's words as a table. Reference, not a drill: nothing here is
 * recorded, because reading a list is not evidence of knowing anything.
 */
export function VocabListPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["vocab", chapterId],
    queryFn: () => api.vocab(chapterId),
    enabled: isChapterId(chapterId),
  });

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={isPending}
      error={data ? null : error}
      empty={data && data.length === 0 ? "This lesson has no vocabulary yet." : undefined}
    >
      <DocTitle page="Word list" />
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Word list</h1>
        <BackLink to={`/chapters/${chapterId}`}>Lesson</BackLink>
      </div>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-stone-300 text-xs uppercase tracking-wide text-stone-500 dark:border-stone-700 dark:text-stone-400">
            <th scope="col" className="py-2 pr-4 font-medium">English</th>
            <th scope="col" className="py-2 pr-4 font-medium">Korean</th>
            <th scope="col" className="py-2 font-medium">Part of speech</th>
          </tr>
        </thead>
        <tbody>
          {data?.map((v) => (
            <tr
              key={v.id}
              className="border-b border-stone-200 align-top last:border-0 dark:border-stone-800"
            >
              <td className="py-2 pr-4">
                {v.english.join(", ")}
                {v.notes && (
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                    <Mixed>{v.notes}</Mixed>
                  </p>
                )}
              </td>
              <td className="py-2 pr-4">
                <span className="inline-flex items-center gap-1">
                  <span lang="ko" className="text-lg">
                    {v.korean}
                  </span>
                  <SpeakButton text={v.korean} />
                </span>
              </td>
              <td className="py-2 text-sm text-stone-500 dark:text-stone-400">
                {v.pos}
                {v.speechLevel && ` · ${v.speechLevel}`}
                {v.irregular && ` · ${v.irregular} irregular`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ModuleFrame>
  );
}
