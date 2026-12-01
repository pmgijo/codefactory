import { sessionReviewOn } from "@codefactory/contracts";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useProjectActions } from "@/lib/project-actions";
import { useSnapshot } from "@/lib/queries";
import { SettingRow, SettingsSection } from "./settings-ui";

/**
 * Settings > General: per project, whether CodeFactory reviews a session's pull request by
 * itself (§9 Reviewing a session, `Project.sessionReview`). On by default in an Assisted
 * project and off in a Manual one, until the project says. The factory modes run their own
 * review, so their projects don't show it.
 */
export function SessionReviewSettings() {
  const projects = useSnapshot().data?.projects;
  const { setSessionReview } = useProjectActions();
  const own = projects?.filter((p) => p.autonomyMode === "assisted" || p.autonomyMode === "manual");
  return (
    <SettingsSection
      title="Reviews of pull requests"
      description="When a session you start opens a pull request, another agent reviews it by itself, read-only, in the session's own folder. It starts once the project's pull request gates have passed (or at once when the session's checks are off), and the session waits until the review ends. You can cancel a review from the session."
    >
      {own === undefined ? (
        <div className="px-4 py-3.5" role="status" aria-label="Loading projects">
          <Skeleton className="h-4 w-1/3" />
        </div>
      ) : own.length === 0 ? (
        <p className="px-4 py-3.5 text-2xs text-muted-foreground">
          Add a project to choose this per project.
        </p>
      ) : (
        own.map((project) => {
          const on = sessionReviewOn(project);
          const note = project.sessionReview === undefined ? " (the default for this project)" : "";
          return (
            <SettingRow
              key={project.id}
              label={project.name}
              help={
                on
                  ? `A session's pull request is reviewed by itself${note}.`
                  : `No review starts by itself${note}. Use Review with another agent on a session when you want one.`
              }
            >
              <Switch
                aria-label={`Review ${project.name}'s sessions' pull requests by themselves`}
                checked={on}
                onCheckedChange={(next) => void setSessionReview(project, next)}
              />
            </SettingRow>
          );
        })
      )}
    </SettingsSection>
  );
}
