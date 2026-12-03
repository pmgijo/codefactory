import { type Project, type SonarAnalysis, SonarLink } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Plus, ScanSearch, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Segmented, SettingsSection, useSettings } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSonarDetect, useSonarLink } from "@/lib/sonar";

type Row = { path: string; key: string };

const rowsOf = (project: Project): Row[] =>
  project.sonar?.keys.map((k) => ({ path: k.path, key: k.key })) ?? [{ path: "", key: "" }];

/**
 * Project page › Settings › SonarQube (`docs/sonar.md`): the project's Sonar project keys (one for
 * the repository, or one per folder in a monorepo), the GitHub check that reports Sonar's gate,
 * and whether the CI analyses pull requests or branches. "Find in the repository" proposes the
 * keys from `sonar-project.properties` files and workflow scanner arguments.
 */
export function ProjectSonarSettings({ project }: { project: Project }) {
  const { settings } = useSettings();
  const link = useSonarLink(project);
  const detect = useSonarDetect(project.id);
  const [rows, setRows] = useState<Row[]>(() => rowsOf(project));
  const [checkName, setCheckName] = useState(project.sonar?.checkName ?? "");
  const [analysis, setAnalysis] = useState<SonarAnalysis>(project.sonar?.analysis ?? "pullRequest");
  const kept = rows.filter((r) => r.key.trim() || r.path.trim());
  const parsed = SonarLink.safeParse({ keys: kept, checkName, analysis });
  const problem = kept.length > 0 && !parsed.success ? parsed.error.issues[0]?.message : null;
  const saved = JSON.stringify(project.sonar ?? null);
  const changed = parsed.success ? JSON.stringify(parsed.data) !== saved : kept.length > 0;

  const find = () =>
    detect.mutate(undefined, {
      onSuccess: ({ keys }) => {
        if (keys.length === 0) {
          toast("No Sonar keys found", {
            description:
              "No sonar-project.properties file or scanner argument names one. Enter them by hand.",
          });
          return;
        }
        setRows(keys.map((k) => ({ path: k.path, key: k.key })));
        toast.success(`Found ${keys.length} Sonar key${keys.length === 1 ? "" : "s"}`, {
          description: "Check them, then save.",
        });
      },
    });
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (parsed.success) link.mutate(parsed.data);
  };
  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <SettingsSection
      title="SonarQube"
      description="When this project's Sonar check fails on a pull request, its quality gate, issues and hotspots show in the PR panel and go to the agent that owns the pull request."
    >
      <form className="space-y-3 px-3.5 py-3" onSubmit={save} data-testid="project-sonar">
        {!settings.sonar.url && (
          <p className="text-2xs text-status-waiting">
            Set up the Sonar server and token first, in{" "}
            <Link to="/settings/$section" params={{ section: "sonar" }} className="underline">
              Settings › SonarQube
            </Link>
            .
          </p>
        )}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Sonar projects</span>
            <span className="text-3xs text-muted-foreground">
              One for the whole repository, or one per app folder in a monorepo.
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="ml-auto"
              disabled={detect.isPending}
              onClick={find}
            >
              <ScanSearch /> Find in the repository
            </Button>
          </div>
          <div className="grid grid-cols-[1fr_1fr_auto] gap-x-2 gap-y-1.5">
            <span className="text-3xs text-muted-foreground">
              Folder (empty: the whole repository)
            </span>
            <span className="text-3xs text-muted-foreground">Project key</span>
            <span />
            {rows.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place by position
              <div key={i} className="contents">
                <Input
                  aria-label={`Folder ${i + 1}`}
                  placeholder="apps/offer-api"
                  value={r.path}
                  onChange={(e) => setRow(i, { path: e.target.value })}
                  className="h-8 font-mono text-xs"
                />
                <Input
                  aria-label={`Project key ${i + 1}`}
                  placeholder="acme_offer-api"
                  value={r.key}
                  onChange={(e) => setRow(i, { key: e.target.value })}
                  className="h-8 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove Sonar project ${i + 1}`}
                  disabled={rows.length === 1 && !r.key && !r.path}
                  onClick={() =>
                    setRows((all) =>
                      all.length === 1 ? [{ path: "", key: "" }] : all.filter((_, j) => j !== i),
                    )
                  }
                >
                  <X />
                </Button>
              </div>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setRows((all) => [...all, { path: "", key: "" }])}
          >
            <Plus /> Add a Sonar project
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="sonar-check" className="text-xs">
              Sonar's check on GitHub{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="sonar-check"
              placeholder="Any check whose name says “sonar”"
              value={checkName}
              onChange={(e) => setCheckName(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <span className="block text-xs font-medium">The CI analyses</span>
            <Segmented
              value={analysis}
              onChange={setAnalysis}
              options={[
                { value: "pullRequest", label: "Pull requests" },
                { value: "branch", label: "Branches" },
              ]}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {problem && <span className="text-3xs text-status-failed">{problem}</span>}
          <div className="ml-auto flex gap-2">
            {project.sonar && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={link.isPending}
                onClick={() =>
                  link.mutate(null, {
                    onSuccess: () => {
                      setRows([{ path: "", key: "" }]);
                      setCheckName("");
                      setAnalysis("pullRequest");
                    },
                  })
                }
              >
                Unlink
              </Button>
            )}
            <Button
              type="submit"
              size="sm"
              disabled={!parsed.success || !changed || link.isPending}
            >
              {project.sonar ? "Save" : "Link"}
            </Button>
          </div>
        </div>
      </form>
    </SettingsSection>
  );
}
