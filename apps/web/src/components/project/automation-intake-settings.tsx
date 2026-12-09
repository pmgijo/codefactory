import { AutomationIntake, type Project } from "@codefactory/contracts";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Segmented, SettingRow, SettingsSection } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useClient } from "@/lib/api";

export function AutomationIntakeSettings({ project }: { project: Project }) {
  const client = useClient();
  const initial = AutomationIntake.parse(project.automationIntake ?? {});
  const [source, setSource] = useState(initial.source);
  const [githubLabel, setGithubLabel] = useState(initial.githubLabel ?? "");
  const [jiraLabel, setJiraLabel] = useState(initial.jiraLabel);
  const parsed = AutomationIntake.safeParse({
    source,
    githubLabel: githubLabel.trim() || null,
    jiraLabel,
  });
  const save = useMutation({
    mutationFn: (intake: AutomationIntake) =>
      client.updateProject(project.id, { automationIntake: intake }),
    onSuccess: () => toast.success("Issue intake settings saved"),
    onError: (error) =>
      toast.error("Issue intake settings not saved", { description: error.message }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (parsed.success) save.mutate(parsed.data);
  };
  return (
    <SettingsSection
      title="Automation issue intake"
      description="Choose where Assisted mode finds work. Enable an issue triage or issue-triggered automation separately. Factory modes use their own intake."
    >
      <form onSubmit={submit} data-testid="automation-intake-settings">
        <SettingRow
          label="Issue source"
          help="Only the selected sources can start automatic issue work."
          stacked
        >
          <Segmented
            value={source}
            onChange={setSource}
            options={[
              { value: "both", label: "Both" },
              { value: "github", label: "GitHub" },
              { value: "jira", label: "Jira" },
            ]}
          />
        </SettingRow>
        <div className="space-y-3 border-t border-border px-3.5 py-3">
          <div className="space-y-1">
            <Label htmlFor="intake-github-label">GitHub intake label</Label>
            <Input
              id="intake-github-label"
              value={githubLabel}
              maxLength={255}
              onChange={(e) => setGithubLabel(e.target.value)}
            />
            <p className="text-2xs text-muted-foreground">
              Blank keeps the automation's own event filters. A label also picks up existing open
              issues.
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="intake-jira-label">Jira intake label</Label>
            <Input
              id="intake-jira-label"
              value={jiraLabel}
              maxLength={255}
              onChange={(e) => setJiraLabel(e.target.value)}
              required
            />
            <p className="text-2xs text-muted-foreground">
              Tasks must also be assigned to your signed-in Jira account and not done. Jira intake
              uses the enabled issue triage automation; custom issue-event automations use GitHub
              events.
            </p>
          </div>
          {source !== "github" && !project.jira && (
            <p className="text-2xs text-muted-foreground">Link Jira below to take in Jira tasks.</p>
          )}
          {project.kind !== "github" && (
            <p className="text-2xs text-muted-foreground">
              Connect a GitHub repository to enable issue triage, including for Jira tasks.
            </p>
          )}
          {!parsed.success && (
            <p className="text-2xs text-status-failed">{parsed.error.issues[0]?.message}</p>
          )}
          <Button type="submit" size="sm" disabled={!parsed.success || save.isPending}>
            Save issue intake
          </Button>
        </div>
      </form>
    </SettingsSection>
  );
}
