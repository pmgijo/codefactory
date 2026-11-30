import { type Project, ProjectTiers, sessionReviewOn } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { TierRow, TiersSwitch } from "@/components/factory/tier-pickers";
import { SettingsSection } from "@/components/settings/settings-ui";
import { useProjectActions } from "@/lib/project-actions";

/**
 * Project page > Settings, Assisted and Manual only: the project's tiers (§15.4,
 * `Project.tiers`). A session a person starts keeps the model they picked, so the only turns a
 * tier reaches here are CodeFactory's default review of the session's pull request, which runs
 * on the Strong tier. Mid and Small are used only by a factory's builders, so only Strong is
 * shown. No running session changes model here (the review is a session of its own), so the
 * prompt-cache note of the factory's tiers isn't shown. Every change saves at once as a patch
 * naming only what changed.
 */
export function ProjectTiersSettings({ project }: { project: Project }) {
  const { setTiers } = useProjectActions();
  if (project.autonomyMode !== "assisted" && project.autonomyMode !== "manual") return null;
  const tiers = project.tiers ?? ProjectTiers.parse({});
  const reviewOff = !sessionReviewOn(project);
  return (
    <SettingsSection
      title="Models per step"
      description="Sessions you start keep the model you pick. In this project a tier reaches only CodeFactory's default review of your session's pull request, which runs on the Strong tier. Mid and Small are used by a factory's builders, so they aren't used in Assisted and Manual and aren't shown here."
    >
      <div className="space-y-3 px-3.5 py-3" data-testid="project-tiers">
        <TiersSwitch
          checked={tiers.enabled}
          offHelp="Off: the default review runs on the reviewer it would choose without tiers, whatever is set here."
          onChange={(enabled) => void setTiers(project, { enabled })}
        />
        <TierRow
          tier="strong"
          value={tiers.tiers.strong}
          steps="Used for the default review of your session's pull request."
          unset="the review runs on the reviewer it would choose"
          disabled={!tiers.enabled}
          onChange={(strong) => void setTiers(project, { tiers: { strong } })}
        />
        {reviewOff && (
          <p className="text-3xs text-status-waiting">
            Reviews of pull requests are off for this project, so this is used only once you turn
            them on in{" "}
            <Link
              to="/settings/$section"
              params={{ section: "general" }}
              className="underline underline-offset-2 hover:text-foreground"
            >
              Settings → General
            </Link>
            .
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
