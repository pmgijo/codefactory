import type { Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Bot } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import { ageShort, statusLabel, statusTone } from "@/lib/format";
import { TREE_MAX_WORKERS } from "@/lib/project-tree";
import { cn } from "@/lib/utils";

const row =
  "flex min-h-8 items-center gap-2 rounded-md px-2 text-[13px] transition-colors hover:bg-accent/50 pointer-coarse:min-h-10";

/** What a session is doing, in a few words: its progress line, else its status. */
function doing(s: Session): string {
  return s.progress?.text ?? statusLabel[s.status];
}

function Worker({ session }: { session: Session }) {
  const tone = statusTone[session.status];
  return (
    <li>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.id }}
        className={row}
        data-testid="home-tree-worker"
      >
        <StatusDot status={session.status} />
        <span className="min-w-0 flex-1 truncate">{session.title ?? session.purpose}</span>
        <span
          className={cn(
            "hidden max-w-[40%] truncate text-2xs sm:inline",
            tone === "waiting" ? "font-medium text-status-waiting" : "text-muted-foreground",
            tone === "running" && "text-shine",
          )}
        >
          {doing(session)}
        </span>
        <span className="w-8 shrink-0 text-right text-3xs text-muted-foreground tabular-nums">
          {ageShort(session.updatedAt)}
        </span>
      </Link>
    </li>
  );
}

/**
 * A project's tree on Home: its Assistant, then its workers (needs you first), each a link to its
 * chat. The Assistant row says "Not started" until its first message.
 */
export function ProjectTreeRows({
  projectId,
  assistant,
  workers,
}: {
  projectId: string;
  assistant: Session | undefined;
  workers: Session[];
}) {
  const shown = workers.slice(0, TREE_MAX_WORKERS);
  const more = workers.length - shown.length;
  return (
    <ul
      className="mt-3 ml-2.5 flex flex-col gap-px border-l border-border pl-2"
      data-testid="home-project-tree"
    >
      <li>
        <Link
          to="/projects/$projectId/pm"
          params={{ projectId }}
          className={row}
          data-testid="home-tree-assistant"
        >
          <Bot className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="font-medium">Assistant</span>
          <span className="ml-auto text-2xs text-muted-foreground">
            {assistant ? doing(assistant) : "Not started"}
          </span>
        </Link>
      </li>
      {shown.map((s) => (
        <Worker key={s.id} session={s} />
      ))}
      {workers.length === 0 && (
        <li className="px-2 py-1.5 text-2xs text-muted-foreground">No workers yet</li>
      )}
      {more > 0 && (
        <li>
          <Link
            to="/projects/$projectId"
            params={{ projectId }}
            search={{ tab: "sessions" }}
            className={cn(row, "min-h-7 text-2xs text-muted-foreground")}
          >
            {more} more {more === 1 ? "worker" : "workers"}
          </Link>
        </li>
      )}
    </ul>
  );
}
