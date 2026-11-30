import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, RefreshCw, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { ChangesSection, FactsSection } from "@/components/ground-truth/facts-section";
import { GatesSection, ProtectedPathsSection } from "@/components/ground-truth/gates-section";
import { SurveySection } from "@/components/ground-truth/survey-section";
import { ProjectFrame } from "@/components/project/project-frame";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { groundTruthKeys, useGroundTruth } from "@/lib/ground-truth";
import { useProject } from "@/lib/queries";

/**
 * A project's ground truth (§12.8): what CodeFactory read from its manifests and configs, with
 * the file each fact came from; the gates that follow, with Apply; and the survey's drafts,
 * reviewed through the Context page. None of it blocks the factory.
 */
export function GroundTruthPage({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const client = useClient();
  const queryClient = useQueryClient();
  const { data, error } = useGroundTruth(projectId);
  const set = (res: Awaited<ReturnType<typeof client.groundTruth.view>>) =>
    queryClient.setQueryData(groundTruthKeys.view(projectId), res);
  const scan = useMutation({
    mutationFn: () => client.groundTruth.scan(projectId),
    onSuccess: set,
    onError: (e) => toast.error("Couldn't scan the project", { description: e.message }),
  });
  const survey = useMutation({
    mutationFn: () => client.groundTruth.survey(projectId),
    onSuccess: (res) => {
      set(res);
      toast.success("Survey started", {
        description: "A Read-only agent reads the codebase; its documents arrive here as drafts.",
      });
    },
    onError: (e) => toast.error("Couldn't start the survey", { description: e.message }),
  });
  if (!project) return null;
  const gt = data?.groundTruth;
  const facts = gt?.facts;
  const running = gt?.survey?.status === "running";
  return (
    <ProjectFrame
      projectId={projectId}
      section="context"
      actions={
        <>
          <Button size="sm" variant="ghost" asChild>
            <Link to="/projects/$projectId/context" params={{ projectId }}>
              <ArrowLeft /> Context
            </Link>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={scan.isPending}
            onClick={() => scan.mutate()}
            data-testid="ground-truth-scan"
          >
            <RefreshCw className={scan.isPending ? "animate-spin" : undefined} /> Scan again
          </Button>
          <Button
            size="sm"
            disabled={running || survey.isPending}
            onClick={() => survey.mutate()}
            data-testid="ground-truth-survey-start"
          >
            <ScanSearch /> Survey the project
          </Button>
        </>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto max-w-4xl space-y-6 px-4 py-5 sm:px-6">
          <header className="space-y-1">
            <h2 className="text-base font-semibold">Ground truth</h2>
            <p className="text-[13px] text-muted-foreground">
              What CodeFactory read about this codebase from its manifests and configs, with no
              model, and the gates that follow from it. It never blocks the factory: without
              approved ground truth the factory still runs, but its interviews find less in context
              and end with more assumptions.
            </p>
            {facts && (
              <p className="text-2xs text-muted-foreground" data-testid="ground-truth-ref">
                Read from{" "}
                {facts.ref.kind === "commit" ? (
                  <>
                    <code className="font-mono">{facts.ref.branch}</code> at{" "}
                    <code className="font-mono">{facts.ref.sha.slice(0, 7)}</code>
                  </>
                ) : (
                  "the project folder"
                )}
                {gt?.scannedAt && ` · scanned ${new Date(gt.scannedAt).toLocaleString()}`}
              </p>
            )}
          </header>
          {error ? (
            <p className="text-sm text-muted-foreground">{error.message}</p>
          ) : !data || !gt ? (
            <Skeleton className="h-64 rounded-xl" />
          ) : (
            <>
              {gt.scanError && (
                <div className="flex items-start gap-2 rounded-xl border border-status-failed/30 bg-status-failed/[0.05] px-3.5 py-2.5 text-[13px]">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-failed" />
                  <span>
                    The last scan failed: {gt.scanError}
                    {facts && " The facts below are from the scan before."}
                  </span>
                </div>
              )}
              {gt.changes && <ChangesSection changes={gt.changes} />}
              <GatesSection key={gt.fingerprint ?? "none"} projectId={projectId} data={data} />
              <ProtectedPathsSection
                key={`p:${gt.fingerprint ?? "none"}`}
                projectId={projectId}
                data={data}
              />
              <SurveySection projectId={projectId} data={data} />
              {facts && <FactsSection facts={facts} />}
            </>
          )}
        </div>
      </div>
    </ProjectFrame>
  );
}
