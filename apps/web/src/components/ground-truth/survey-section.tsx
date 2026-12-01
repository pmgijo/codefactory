import type { GroundTruthResponse } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { groundTruthKeys } from "@/lib/ground-truth";

const KIND_LABEL = {
  architecture: "Architecture",
  conventions: "Conventions",
  how_to_run: "How to run and test",
  unknowns: "What it couldn't work out",
} as const;

/**
 * The agent survey (§12.8): its state, and its drafts, each reviewed through the Context page's
 * existing draft review. Nothing it wrote reaches an agent before a person approves it.
 */
export function SurveySection({
  projectId,
  data,
}: {
  projectId: string;
  data: GroundTruthResponse;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const survey = data.groundTruth.survey;
  const waiting = new Set(data.waitingDrafts);
  const stop = useMutation({
    mutationFn: () => client.groundTruth.stopSurvey(projectId),
    onSuccess: (res) => queryClient.setQueryData(groundTruthKeys.view(projectId), res),
    onError: (e) => toast.error("Couldn't stop the survey", { description: e.message }),
  });
  return (
    <section aria-label="Survey" data-testid="ground-truth-survey">
      <SectionLabel className="mb-2">Survey drafts</SectionLabel>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        <div className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
          {survey?.status === "running" && <Loader2 className="size-3.5 animate-spin" />}
          <span className="min-w-0 flex-1">
            {!survey &&
              "Not surveyed yet. A Read-only agent writes the architecture, conventions, how to run it and what it couldn't work out, as drafts for you to review."}
            {survey?.status === "running" && "The surveyor is reading the codebase (Read-only)."}
            {survey?.status === "done" && "The survey finished."}
            {survey?.status === "stopped" && "The survey was stopped. Its drafts stay."}
            {survey?.status === "failed" && (
              <span className="text-status-failed">
                The survey failed: {survey.error ?? "unknown reason"}
              </span>
            )}
            {survey && (
              <span className="block text-2xs text-muted-foreground">
                {survey.trigger === "mode_switch"
                  ? "Started when the project entered a factory mode"
                  : "Started from this page"}
                {survey.provider !== "none" && ` · ${survey.provider}`}
              </span>
            )}
          </span>
          {survey?.status === "running" && (
            <Button
              size="sm"
              variant="outline"
              disabled={stop.isPending}
              onClick={() => stop.mutate()}
            >
              Stop
            </Button>
          )}
        </div>
        {survey?.drafts.map((d) => {
          const open = waiting.has(d.slug);
          return (
            <div
              key={d.slug}
              className="flex items-center gap-3 px-3.5 py-2"
              data-testid="ground-truth-draft"
            >
              <FileText className="size-4 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{KIND_LABEL[d.kind]}</span>
                <code className="block truncate font-mono text-2xs text-muted-foreground">
                  {d.slug}
                </code>
              </span>
              {open ? (
                <Button size="sm" variant="outline" asChild>
                  <Link
                    to="/projects/$projectId/context"
                    params={{ projectId }}
                    search={{ draft: d.slug }}
                  >
                    Review
                  </Link>
                </Button>
              ) : (
                <span className="text-2xs text-muted-foreground">Decided</span>
              )}
            </div>
          );
        })}
        {data.waitingDrafts
          .filter((slug) => !survey?.drafts.some((d) => d.slug === slug))
          .map((slug) => (
            <div key={slug} className="flex items-center gap-3 px-3.5 py-2">
              <FileText className="size-4 text-muted-foreground" />
              <code className="min-w-0 flex-1 truncate font-mono text-xs">{slug}</code>
              <Button size="sm" variant="outline" asChild>
                <Link
                  to="/projects/$projectId/context"
                  params={{ projectId }}
                  search={{ draft: slug }}
                >
                  Review
                </Link>
              </Button>
            </div>
          ))}
      </div>
    </section>
  );
}
