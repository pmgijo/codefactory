import {
  FACTORY_INTAKE_SOURCE_NAMES,
  FactoryIntake,
  type FactoryIntakeSource,
  findingsSourceOf,
  type Project,
  SECURITY_FIX_MAX,
  SecuritySeverity,
} from "@codefactory/contracts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Why a source can't be picked for this project, or null when it can. */
export function intakeSourceBlocked(project: Project, source: FactoryIntakeSource): string | null {
  switch (source) {
    case "github":
      return project.kind === "github" ? null : "Needs a GitHub repository";
    case "studio":
      return project.kind === "github" ? null : "Needs a GitHub repository";
    case "jira":
      return project.jira ? null : "Link a Jira space in Settings first";
    case "sonar":
      return project.sonar ? null : "Link a Sonar project in Settings first";
    case "snyk":
      return project.security?.snyk ? null : "Link Snyk in Settings first";
    case "wiz":
      return project.security?.wiz ? null : "Link Wiz in Settings first";
  }
}

const SEVERITY_LABEL: Record<SecuritySeverity, string> = {
  critical: "Critical",
  high: "High and above",
  medium: "Medium and above",
  low: "Low and above",
  info: "Everything",
};

/**
 * The one source the Automated Workflow takes new work from (§10.1 Intake): GitHub issues,
 * Product Studio's accepted stories, Jira tasks, or Snyk, SonarQube or Wiz findings, never a mix. `value` null: none picked yet, and the
 * project keeps the earlier intake (GitHub issues, and Jira tasks when Jira is linked).
 */
export function FactoryIntakePicker({
  project,
  value,
  onChange,
}: {
  project: Project;
  value: FactoryIntake | null;
  onChange: (next: FactoryIntake) => void;
}) {
  const findings = value ? findingsSourceOf(value.source) : null;
  const blocked = value ? intakeSourceBlocked(project, value.source) : null;
  return (
    <div className="space-y-2" data-testid="factory-intake">
      <div className="space-y-1">
        <Label htmlFor="factory-intake-source" className="text-[13px] font-medium">
          Take work from
        </Label>
        <Select
          value={value?.source ?? ""}
          onValueChange={(v) =>
            onChange(FactoryIntake.parse({ ...(value ?? {}), source: v as FactoryIntakeSource }))
          }
        >
          <SelectTrigger id="factory-intake-source" size="sm" className="w-56">
            <SelectValue placeholder="Choose a source" />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(FACTORY_INTAKE_SOURCE_NAMES) as FactoryIntakeSource[]).map((s) => {
              const why = intakeSourceBlocked(project, s);
              return (
                <SelectItem key={s} value={s} disabled={why !== null}>
                  {FACTORY_INTAKE_SOURCE_NAMES[s]}
                  {why && <span className="ml-1 text-3xs text-muted-foreground">· {why}</span>}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        <p className="text-3xs leading-relaxed text-muted-foreground">
          {value
            ? findings
              ? `Each work item is one batch of open ${FACTORY_INTAKE_SOURCE_NAMES[value.source]} findings, sized for one pull request, from ${FACTORY_INTAKE_SOURCE_NAMES[value.source]} only. ${value.source === "wiz" ? "A person merges the result." : "With auto-merge on, the fix merges once every check passes."}`
              : value.source === "jira"
                ? "Tasks assigned to you in Jira and labelled codefactory. A person merges the result."
                : value.source === "studio"
                  ? "Every story you accept in Product Studio is built without pressing Send, highest impact first, a few at a time within your budget."
                  : "Issues opened after the workflow is switched on, or labelled codefactory-factory."
            : "Until you choose, it takes GitHub issues, and Jira tasks when Jira is linked."}{" "}
          Only this source is read; switching lets work in flight finish. Stories you send from
          Product Studio yourself are always built.
        </p>
        {blocked && <p className="text-3xs text-status-failed">{blocked}</p>}
      </div>
      {value && findings && (
        <div className="flex flex-wrap gap-3">
          <div className="space-y-1">
            <Label htmlFor="factory-intake-severity" className="text-2xs">
              Severity
            </Label>
            <Select
              value={value.minSeverity}
              onValueChange={(v) => onChange({ ...value, minSeverity: SecuritySeverity.parse(v) })}
            >
              <SelectTrigger id="factory-intake-severity" size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SecuritySeverity.options.map((s) => (
                  <SelectItem key={s} value={s}>
                    {SEVERITY_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="factory-intake-batch" className="text-2xs">
              Findings per pull request
            </Label>
            <Input
              id="factory-intake-batch"
              type="number"
              min={1}
              max={SECURITY_FIX_MAX}
              className="h-8 w-24"
              value={value.batchSize}
              onChange={(e) => {
                const n = Math.round(Number(e.target.value));
                if (n >= 1 && n <= SECURITY_FIX_MAX) onChange({ ...value, batchSize: n });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
