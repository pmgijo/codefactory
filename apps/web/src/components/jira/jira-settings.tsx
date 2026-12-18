import { JiraLink, type Project } from "@codefactory/contracts";
import { CircleCheck, CircleDashed, LogIn, LogOut, TriangleAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { SettingsSection } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useJiraLink, useJiraSignIn, useJiraStatus } from "@/lib/jira";

/**
 * Project page > Settings > Jira (`docs/jira-issue-source.md`): the sign-in to Atlassian (one for
 * every project, through Atlassian's MCP server; the tokens stay in the OS keychain) and this
 * project's link to a Jira space: its site, project key and optional JQL.
 */

/** Signed in or not, with the button that changes it. */
export function JiraSignIn() {
  const { data: status } = useJiraStatus();
  const { signIn, signOut } = useJiraSignIn();
  const state = status?.state ?? "disconnected";
  const sites = status?.sites.map((s) => new URL(s.url).host).join(", ");
  // Signed in, but Atlassian's answer didn't say which account: no task counts as this person's.
  const accountUnknown = state === "connected" && !status?.account;
  return (
    <div
      className="flex items-center gap-3 px-3.5 py-3"
      data-testid="jira-sign-in"
      data-state={state}
    >
      {accountUnknown ? (
        <TriangleAlert className="size-4 shrink-0 text-status-waiting" />
      ) : state === "connected" ? (
        <CircleCheck className="size-4 shrink-0 text-status-done" />
      ) : state === "error" ? (
        <TriangleAlert className="size-4 shrink-0 text-status-failed" />
      ) : (
        <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1 text-xs">
        <div className="font-medium">
          {state === "connected"
            ? "Signed in to Atlassian"
            : state === "pending"
              ? "Waiting for you to finish signing in, in your browser"
              : state === "error"
                ? "Atlassian refused the sign-in"
                : "Not signed in to Atlassian"}
        </div>
        <div className="truncate text-muted-foreground">
          {state === "connected"
            ? sites
              ? `${status?.account ? `As ${status.account.name} · ` : ""}Can reach ${sites}`
              : "No Jira site found for this account"
            : state === "error"
              ? status?.error
              : "Sign in once; every project's Jira link uses it. Your Atlassian admin may need to allow it."}
        </div>
        {accountUnknown && (
          <div className="mt-0.5 text-status-waiting" data-testid="jira-account-unknown">
            CodeFactory can't tell which Atlassian account this is, so it takes in no Jira tasks
            yet. Signing in again may help; the server log says what Atlassian answered.
          </div>
        )}
      </div>
      {state === "connected" ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          <LogOut /> Sign out
        </Button>
      ) : (
        <Button size="sm" disabled={signIn.isPending} onClick={() => signIn.mutate()}>
          <LogIn /> {state === "pending" ? "Open again" : "Sign in"}
        </Button>
      )}
    </div>
  );
}

export function ProjectJiraSettings({ project }: { project: Project }) {
  const link = useJiraLink(project);
  const [site, setSite] = useState(project.jira?.site ?? "");
  const [key, setKey] = useState(project.jira?.projectKey ?? "");
  const [jql, setJql] = useState(project.jira?.jql ?? "");
  const parsed = JiraLink.safeParse({ site, projectKey: key, jql: jql.trim() || null });
  const problem = site || key ? (parsed.success ? null : parsed.error.issues[0]?.message) : null;
  const changed =
    site !== (project.jira?.site ?? "") ||
    key !== (project.jira?.projectKey ?? "") ||
    jql !== (project.jira?.jql ?? "");
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (parsed.success) link.mutate(parsed.data);
  };
  return (
    <SettingsSection
      title="Jira"
      description="Take this project's tasks from a Jira Cloud space. Its open tasks are listed in the project's Jira tab, read every few minutes; nothing is written to Jira."
    >
      <div
        className="divide-y divide-border rounded-lg border border-border"
        data-testid="project-jira"
      >
        <JiraSignIn />
        <form className="grid gap-3 px-3.5 py-3 sm:grid-cols-2" onSubmit={save}>
          <div className="space-y-1">
            <Label htmlFor="jira-site" className="text-xs">
              Site
            </Label>
            <Input
              id="jira-site"
              placeholder="acme.atlassian.net"
              value={site}
              onChange={(e) => setSite(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="jira-key" className="text-xs">
              Project key
            </Label>
            <Input
              id="jira-key"
              placeholder="PAY"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="jira-jql" className="text-xs">
              More JQL <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="jira-jql"
              rows={2}
              className="font-mono text-xs"
              placeholder="assignee = currentUser() AND sprint in openSprints()"
              value={jql}
              onChange={(e) => setJql(e.target.value)}
            />
            <p className="text-3xs text-muted-foreground">
              Added to “project = {key.trim().toUpperCase() || "KEY"} AND statusCategory != Done”
              with AND.
            </p>
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            {problem && <span className="text-3xs text-status-failed">{problem}</span>}
            <div className="ml-auto flex gap-2">
              {project.jira && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={link.isPending}
                  onClick={() => link.mutate(null)}
                >
                  Unlink
                </Button>
              )}
              <Button
                type="submit"
                size="sm"
                disabled={!parsed.success || !changed || link.isPending}
              >
                {project.jira ? "Save" : "Link"}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </SettingsSection>
  );
}
