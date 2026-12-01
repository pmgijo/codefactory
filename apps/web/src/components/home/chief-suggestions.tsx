import { CircleDot, FolderPlus, ListTodo, Sparkles, Workflow } from "lucide-react";
import { useSetupProgress } from "@/lib/first-run";
import { useServerReach } from "@/lib/server-reach";
import { type Suggestion, SuggestionGrid } from "./suggestion-grid";

/**
 * Chief's first suggestions (§13), fitted to what exists: setting up a project while there is
 * none, what is running once there are some, and GitHub triage only when GitHub is connected.
 */
export function chiefSuggestions(facts: { projects: number; github: boolean }): Suggestion[] {
  const has = facts.projects > 0;
  const items: (Suggestion | false)[] = [
    !has && { icon: FolderPlus, text: "Set up my first project" },
    has && { icon: ListTodo, text: "What's running across my projects?" },
    { icon: Sparkles, text: "What can you do?" },
    facts.github && { icon: CircleDot, text: "Triage my open GitHub issues" },
    { icon: Workflow, text: "How do the project modes differ?" },
  ];
  return items.filter((s): s is Suggestion => s !== false).slice(0, 4);
}

/** The empty dock: what Chief is, and suggestions that fill its composer. */
export function ChiefEmpty({ draftKey }: { draftKey: string }) {
  const progress = useSetupProgress(useServerReach() === "online");
  const items = chiefSuggestions({
    projects: progress.projects,
    github: progress.github?.connected === true,
  });
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin" data-testid="chief-empty">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Chief knows what is running in every project and hands work to the Assistants. Your first
        message starts it.
      </p>
      <SuggestionGrid draftKey={draftKey} items={items} className="mt-4 max-w-none" />
    </div>
  );
}
