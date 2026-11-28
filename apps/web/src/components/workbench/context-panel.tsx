import type { Session } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SectionLabel } from "@/components/common/bits";
import { useClient } from "@/lib/api";
import { ContextWindow } from "./context-window";
import { LoadedConfig } from "./loaded-config";

/** One row of the list: a recorded document, or one of a plan's. */
interface DocRow {
  slug: string;
  title: string;
  reason: "always" | "match" | "similar" | "added";
  similarity?: number | undefined;
  matched: string[];
  /** Known for a plan's entry only: a recorded one was sent before anyone could tell. */
  overdue: boolean;
}

/**
 * The project documents this session's first message carried and why (§12.7), as recorded when
 * it started. A session that recorded none (an older one, or one an Assistant or an automation
 * started) shows what a brief for its task would carry now, the same plan "Try a brief" shows,
 * and says so. Nothing is sent or counted by looking.
 */
function ProjectContext({ session }: { session: Session }) {
  const client = useClient();
  const projectId = session.projectId;
  const detail = useQuery({
    queryKey: ["session-detail", session.id],
    queryFn: () => client.getSessionDetail(session.id),
  });
  const sent = detail.data?.startMeta?.context;
  const plan = useQuery({
    queryKey: ["context", "plan", projectId, session.purpose, "session"],
    queryFn: () => client.context.plan(projectId ?? "", { text: session.purpose }),
    enabled: projectId !== null && detail.isSuccess && !sent,
  });
  if (projectId === null) return null;
  const injected: DocRow[] = sent
    ? sent.sent.map((d) => ({ ...d, overdue: false }))
    : (plan.data?.plan.injected ?? []);
  return (
    <section className="space-y-2" data-testid="session-project-context">
      <div className="flex items-baseline justify-between">
        <h3 className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
          From the project's context
        </h3>
        <Link
          to="/projects/$projectId/context"
          params={{ projectId }}
          className="text-3xs text-muted-foreground hover:text-foreground"
        >
          Open library
        </Link>
      </div>
      {(sent || plan.data) && injected.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-2xs text-muted-foreground">
          {sent ? "No document was sent with the first message." : "No document matches this task."}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {injected.map((d) => (
            <li key={d.slug} className="px-3 py-2" data-testid="session-context-doc">
              <Link
                to="/projects/$projectId/context"
                params={{ projectId }}
                search={{ doc: d.slug }}
                className="text-[13px] font-medium hover:underline"
              >
                {d.title}
              </Link>
              <p className="text-3xs text-muted-foreground">
                {d.reason === "always"
                  ? "Sent in every brief"
                  : d.reason === "added"
                    ? "Added by you"
                    : d.reason === "similar"
                      ? `Similar to the work${d.similarity !== undefined ? ` (${d.similarity.toFixed(2)})` : ""}`
                      : `Matches: ${d.matched.join(", ")}`}
                {d.overdue && <span className="text-status-waiting"> · review overdue</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {sent && (
        <p className="text-3xs text-muted-foreground" data-testid="session-context-sent">
          Sent with the first message, about {sent.tokens} tokens
          {sent.named.length > 0 && `; ${sent.named.length} more named for the agent to read`}. The
          agent reads the rest of the library when it needs it.
        </p>
      )}
      {!sent && plan.data && (
        <p className="text-3xs text-muted-foreground" data-testid="session-context-preview">
          Not recorded for this session. What a brief for its task would carry now: about{" "}
          {plan.data.plan.tokens} tokens; {plan.data.plan.more} more in the library for the agent to
          read when it needs them.
        </p>
      )}
    </section>
  );
}

/** The session's Context tab: the window, the project's documents and what else is loaded. */
export function ContextPanel({ session }: { session: Session }) {
  return (
    <div className="h-full space-y-5 overflow-y-auto p-4 scroll-thin" data-testid="context-panel">
      <ContextWindow session={session} />
      <ProjectContext session={session} />
      <div>
        <SectionLabel className="mb-2">Also loaded</SectionLabel>
        <LoadedConfig session={session} />
      </div>
    </div>
  );
}
