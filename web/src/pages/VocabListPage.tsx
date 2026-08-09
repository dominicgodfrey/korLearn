import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { api } from "../api";
import { ModuleFrame, SpeakButton } from "../components/Module";

/**
 * The chapter's words as a table. Reference, not a drill: nothing here is
 * recorded, because reading a list is not evidence of knowing anything.
 */
export function VocabListPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["vocab", chapterId],
    queryFn: () => api.vocab(chapterId),
    enabled: Number.isFinite(chapterId),
  });

  return (
    <ModuleFrame loading={isPending} error={error}>
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight">Word list</h1>
        <Link to={`/chapters/${chapterId}`} className="text-sm text-stone-500 hover:underline">
          Back to chapter
        </Link>
      </div>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-stone-300 text-xs uppercase tracking-wide text-stone-500 dark:border-stone-700">
            <th className="py-2 pr-4 font-medium">English</th>
            <th className="py-2 pr-4 font-medium">Korean</th>
            <th className="py-2 font-medium">Part of speech</th>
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
                  <p className="mt-0.5 text-xs text-stone-500">{v.notes}</p>
                )}
              </td>
              <td className="py-2 pr-4 font-korean text-lg">
                <span className="mr-2">{v.korean}</span>
                <SpeakButton text={v.korean} />
              </td>
              <td className="py-2 text-sm text-stone-500">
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
