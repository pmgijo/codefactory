import { type Project, SecurityLink, type SnykTarget } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ScanSearch, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { SettingsSection, useSettings } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSecurityLink, useSnykTargets } from "@/lib/security";

const repoOf = (project: Project) =>
  project.kind === "github" ? `${project.github.owner}/${project.github.repo}` : "";

/**
 * Project page › Settings › Snyk & Wiz (`docs/security-issues.md`): the project's Snyk targets
 * (found by its repository's name) and its repository in Wiz, optionally narrowed to a Wiz
 * project. Its open issues then show under Security.
 */
export function ProjectSecuritySettings({ project }: { project: Project }) {
  const { settings } = useSettings();
  const link = useSecurityLink(project);
  const find = useSnykTargets(project.id);
  const saved = project.security;
  const [targets, setTargets] = useState<SnykTarget[]>(saved?.snyk?.targets ?? []);
  const [found, setFound] = useState<SnykTarget[] | null>(null);
  const [useWiz, setUseWiz] = useState(Boolean(saved?.wiz));
  const [repository, setRepository] = useState(saved?.wiz?.repository ?? repoOf(project));
  const [wizProject, setWizProject] = useState(saved?.wiz?.projectId ?? "");

  const draft = {
    ...(targets.length ? { snyk: { targets } } : {}),
    ...(useWiz ? { wiz: { repository, projectId: wizProject } } : {}),
  };
  const empty = !draft.snyk && !draft.wiz;
  const parsed = SecurityLink.safeParse(draft);
  const problem = !empty && !parsed.success ? parsed.error.issues[0]?.message : null;
  const changed = parsed.success && JSON.stringify(parsed.data) !== JSON.stringify(saved ?? null);
  const snykReady = Boolean(settings.snyk.orgId);
  const wizReady = Boolean(settings.wiz.apiUrl && settings.wiz.clientId);

  const lookUp = () =>
    find.mutate(undefined, {
      onSuccess: ({ targets: list }) => {
        setFound(list.map(({ id, name }) => ({ id, name })));
        if (list.length === 0) {
          toast("No Snyk target matches this repository", {
            description: "Import the repository in Snyk, or check the organization in Settings.",
          });
        }
      },
    });
  const toggle = (t: SnykTarget, on: boolean) =>
    setTargets((all) => (on ? [...all, t] : all.filter((x) => x.id !== t.id)));
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (empty) link.mutate(null);
    else if (parsed.success) link.mutate(parsed.data);
  };

  return (
    <SettingsSection
      title="Snyk & Wiz"
      description="Where this repository is in your company's Snyk organization and Wiz tenant. Its open security issues then show under Security, where you can have an agent fix them."
    >
      <form className="space-y-4 px-3.5 py-3" onSubmit={save} data-testid="project-security">
        {(!snykReady || !wizReady) && (
          <p className="text-2xs text-status-waiting">
            Connect {!snykReady && !wizReady ? "Snyk and Wiz" : !snykReady ? "Snyk" : "Wiz"} first,
            in{" "}
            <Link to="/settings/$section" params={{ section: "security" }} className="underline">
              Settings › Snyk & Wiz
            </Link>
            .
          </p>
        )}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Snyk targets</span>
            <span className="text-3xs text-muted-foreground">
              The repository as Snyk monitors it (one target holds a project per manifest).
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="ml-auto"
              disabled={!snykReady || project.kind !== "github" || find.isPending}
              onClick={lookUp}
            >
              <ScanSearch /> Find in Snyk
            </Button>
          </div>
          {targets.length === 0 && !found && (
            <p className="text-3xs text-muted-foreground">Not linked to Snyk.</p>
          )}
          <ul className="space-y-1">
            {targets.map((t) => (
              <li key={t.id} className="flex items-center gap-2 text-xs">
                <span className="font-mono">{t.name}</span>
                <span className="truncate text-3xs text-muted-foreground">{t.id}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="ml-auto"
                  aria-label={`Unlink Snyk target ${t.name}`}
                  onClick={() => toggle(t, false)}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
          {found?.some((t) => !targets.some((x) => x.id === t.id)) && (
            <div className="space-y-1 rounded-md border border-border p-2">
              <span className="text-3xs text-muted-foreground">Found in Snyk: tick to link.</span>
              {found
                .filter((t) => !targets.some((x) => x.id === t.id))
                .map((t) => (
                  <Label key={t.id} className="flex items-center gap-2 text-xs font-normal">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      onChange={(e) => toggle(t, e.target.checked)}
                    />
                    <span className="font-mono">{t.name}</span>
                  </Label>
                ))}
            </div>
          )}
        </div>
        <div className="space-y-1.5">
          <Label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={useWiz}
              onChange={(e) => setUseWiz(e.target.checked)}
            />
            Read this repository from Wiz
          </Label>
          {useWiz && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="wiz-repository" className="text-xs">
                  Repository in Wiz
                </Label>
                <Input
                  id="wiz-repository"
                  placeholder="acme/offer-api"
                  value={repository}
                  onChange={(e) => setRepository(e.target.value)}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="wiz-project" className="text-xs">
                  Wiz project ID{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional, makes reads faster)
                  </span>
                </Label>
                <Input
                  id="wiz-project"
                  placeholder="Any project"
                  value={wizProject}
                  onChange={(e) => setWizProject(e.target.value)}
                  className="h-8 font-mono text-xs"
                />
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {problem && <span className="text-3xs text-status-failed">{problem}</span>}
          <div className="ml-auto flex gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={link.isPending || (empty ? !saved : !changed)}
            >
              {empty && saved ? "Unlink" : saved ? "Save" : "Link"}
            </Button>
          </div>
        </div>
      </form>
    </SettingsSection>
  );
}
