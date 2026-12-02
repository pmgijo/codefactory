import { Link } from "@tanstack/react-router";
import { MessageSquarePlus } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A project without active sessions: what a session is, and how to start one. */
export function EmptySessions({ projectId }: { projectId: string }) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground"
      data-testid="sessions-empty"
    >
      <p>
        No active sessions. A session is one agent working on one task, in its own worktree and
        branch.
      </p>
      <Button size="sm" asChild>
        <Link to="/projects/$projectId/new" params={{ projectId }}>
          <MessageSquarePlus /> Start a session
        </Link>
      </Button>
    </div>
  );
}
