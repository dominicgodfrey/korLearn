import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api } from "../api";
import { factText, gaps } from "../skillUi";
import { Mixed, quietButton } from "./Page";

/**
 * The one thing most worth fixing right now, in a line, for screens that are
 * about something else. Nothing shows until there is something to fix. The
 * whole list, with why, is on Progress.
 */
export function NextUp() {
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const skill = map.data && gaps(map.data)[0];
  if (!skill) return null;

  return (
    <div className="mb-6 flex items-center gap-4 border-y border-line py-3">
      <p className="min-w-0 grow">
        <span className="font-semibold">
          <Mixed>{skill.title}</Mixed>
        </span>
        <span className="block text-quiet">{factText(skill, map.data.skills)}</span>
      </p>
      <Link to={`/practice?skill=${encodeURIComponent(skill.id)}`} className={`${quietButton} shrink-0`}>
        Fix this
      </Link>
    </div>
  );
}
