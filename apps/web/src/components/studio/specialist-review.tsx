import type { StudioEpic, StudioSpecialist, StudioSpecialistNote } from "@codefactory/contracts";
import { Loader2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { Working } from "./work-progress";

export const SPECIALIST_NAME: Record<StudioSpecialist, string> = {
  experience: "Customer experience",
  policy: "Policy and risk",
  codebase: "Codebase analyst",
  users: "Synthetic users",
};

const VERDICT: Record<StudioSpecialistNote["verdict"], { label: string; tone: string }> = {
  object: { label: "Objects", tone: "text-status-failed" },
  concern: { label: "Concern", tone: "text-amber-400" },
  agree: { label: "Agrees", tone: "text-status-done" },
};
const ORDER: StudioSpecialistNote["verdict"][] = ["object", "concern", "agree"];

/**
 * The specialists' review of an epic: each specialist's verdict and reasons, objections first,
 * so a disagreement is in plain sight. Ask again after changing the stories.
 */
export function SpecialistReview({ projectId, epic }: { projectId: string; epic: StudioEpic }) {
  const ask = useStudioCommand(projectId, (c, id) => c.studio.reviewEpic(id, epic.id));
  const review = epic.review;
  const reviewing = review?.status === "reviewing";
  const notes = [...(review?.notes ?? [])].sort(
    (a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict),
  );
  return (
    <div className="space-y-1.5" data-testid="studio-review">
      <Button
        size="xs"
        variant="ghost"
        disabled={reviewing || ask.isPending}
        onClick={() => ask.mutate()}
        aria-label={`Ask the specialists about ${epic.title}`}
      >
        {reviewing ? <Loader2 className="animate-spin" /> : <Users />}
        {reviewing ? "Specialists reviewing…" : review ? "Review again" : "Ask the specialists"}
      </Button>
      {reviewing && review && (
        <Working since={review.startedAt} className="text-2xs">
          {review.notes.length > 0
            ? `${review.notes.length} of 4 have answered`
            : "Reading the stories"}
        </Working>
      )}
      {review?.status === "failed" && <p className="text-2xs text-status-failed">{review.error}</p>}
      {notes.length > 0 && (
        <ul className="space-y-1.5 rounded-md border border-border p-2">
          {notes.map((n) => (
            <li key={n.specialist} className="text-2xs">
              <p>
                <span className="font-medium">{SPECIALIST_NAME[n.specialist]}</span>{" "}
                <span className={cn("font-medium", VERDICT[n.verdict].tone)}>
                  {VERDICT[n.verdict].label}
                </span>
                <span className="text-muted-foreground"> · {n.line}</span>
              </p>
              {n.points.length > 0 && (
                <ul className="mt-0.5 space-y-0.5 pl-3 text-muted-foreground">
                  {n.points.map((p) => (
                    <li key={p}>• {p}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          {review && review.missing.length > 0 && (
            <li className="text-2xs text-muted-foreground">
              No answer from {review.missing.map((m) => SPECIALIST_NAME[m]).join(", ")}.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
