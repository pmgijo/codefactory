import { Bot, CircleDot, GitPullRequest, ListTodo, Workflow } from "lucide-react";
import { SuggestionGrid } from "@/components/home/suggestion-grid";
import { RoleChat } from "@/components/orchestration/role-chat";
import { ProjectFrame } from "@/components/project/project-frame";
import { Switch } from "@/components/ui/switch";
import { useProjectActions } from "@/lib/project-actions";
import { useProject } from "@/lib/queries";

const suggestions = [
  { icon: ListTodo, text: "What's running in this project right now?" },
  { icon: CircleDot, text: "Triage the open issues and tell me which are ready" },
  { icon: GitPullRequest, text: "Which pull requests need attention?" },
  { icon: Workflow, text: "Plan the next piece of work and start an agent on it" },
];

/** A project's Assistant chat (§8.1): triages, plans, starts and steers agent sessions. */
export function PmPage({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const { setAssistantAllPrs } = useProjectActions();
  if (!project) return null;
  return (
    <ProjectFrame projectId={projectId} section="assistant">
      {project.kind === "github" && (
        <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-2">
          <div>
            <label htmlFor="assistant-all-prs" className="text-sm font-medium">
              Track other pull requests
            </label>
            <p className="text-2xs text-muted-foreground">
              Off: only PRs linked to sessions in this CodeFactory. On: all repository PRs.
            </p>
          </div>
          <Switch
            id="assistant-all-prs"
            checked={project.assistantAllPrs === true}
            onCheckedChange={(next) => void setAssistantAllPrs(project, next)}
          />
        </div>
      )}
      <RoleChat
        kind="pm"
        projectId={projectId}
        empty={(draftKey) => (
          <div className="relative flex flex-1 flex-col items-center justify-center px-6 py-10">
            <div className="mb-5 flex size-12 items-center justify-center rounded-2xl border border-border bg-card shadow-sm">
              <Bot className="size-6 text-primary" />
            </div>
            <h2 className="text-2xl font-semibold tracking-tight">{project.name} Assistant</h2>
            <p className="mt-2 max-w-md text-center text-sm text-muted-foreground">
              The Assistant sees everything running in {project.name}, triages issues and starts
              agent sessions. It works read-only; agents make the changes.
            </p>
            <SuggestionGrid draftKey={draftKey} items={suggestions} className="max-w-none" />
          </div>
        )}
      />
    </ProjectFrame>
  );
}
