import { rightAnswer, type Asked } from "../missed";
import { GoOver } from "./Module";
import { Mixed } from "./Page";

/** What was missed on its first try in a run, each with what it should have been. */
export function Missed({ items }: { items: Asked[] }) {
  if (items.length === 0) return null;
  return (
    <GoOver title="What you missed">
      {items.map((item, i) => {
        const { answer, about } = rightAnswer(item);
        return (
          <li key={i} className="border-b border-line py-3">
            <p className="text-lg font-medium leading-snug">
              <Mixed>{answer}</Mixed>
            </p>
            {about && (
              <p className="text-quiet">
                <Mixed>{about}</Mixed>
              </p>
            )}
          </li>
        );
      })}
    </GoOver>
  );
}
