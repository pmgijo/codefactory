import type { Session } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SectionLabel } from "@/components/common/bits";
import { useClient } from "@/lib/api";
import { ContextWindow } from "./context-window";
import { LoadedConfig } from "./loaded-config";

/**
 * The project documents a brief for this session's task would carry, and why (§12.7): the same
 * plan "Try a brief" shows, for the session's purpose. Nothing is sent or counted by looking.
 */
function ProjectContext({ session }: { session: Session }) {
  const client = useClient();
  const projectId = session.projectId;
  const plan = useQuery({
    queryKey: ["context", "plan", projectId, session.purpose, "session"],
    queryFn: () => client.context.plan(projectId ?? "", { text: session.purpose }),
    enabled: projectId !== null,
  });
  if (projectId === null) return null;
  const injected = plan.data?.plan.injected ?? [];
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
      {plan.data && injected.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-2xs text-muted-foreground">
          No document matches this task.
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
                {d.reason === "always" ? "Sent in every brief" : `Matches: ${d.matched.join(", ")}`}
                {d.overdue && <span className="text-status-waiting"> · review overdue</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {plan.data && (
        <p className="text-3xs text-muted-foreground">
          What a brief for this task would carry, about {plan.data.plan.tokens} tokens;{" "}
          {plan.data.plan.more} more in the library for the agent to read when it needs them.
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
