import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, type Skill } from "../api";
import { Mixed } from "./Page";

/**
 * Before a lesson, the one earlier thing worth going over: the weakest of what
 * it rests on. A lesson goes badly when something under it is weak, and this is
 * where you can still do something about it. Says nothing when nothing is weak.
 */
export function GoOverFirst({ chapterId }: { chapterId: number }) {
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills }).data?.skills;
  if (!skills) return null;

  const under = new Set(skills.filter((s) => s.chapterId === chapterId).flatMap((s) => s.requires));
  const weakest = skills
    .filter((s) => under.has(s.id) && s.chapterId !== chapterId && s.mastery.status === "weak")
    .reduce<Skill | null>((a, b) => (a && a.mastery.mastery <= b.mastery.mastery ? a : b), null);
  if (!weakest) return null;

  return (
    <p className="mt-3">
      Before this lesson, go over{" "}
      <Link
        to={`/practice?skill=${encodeURIComponent(weakest.id)}`}
        className="underline decoration-edge underline-offset-4 hover:decoration-ink"
      >
        <Mixed>{weakest.title}</Mixed>
      </Link>
      .
    </p>
  );
}
