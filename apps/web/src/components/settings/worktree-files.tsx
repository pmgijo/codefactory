import {
  DEFAULT_WORKTREE_FILES,
  type Project,
  WorktreeFilePatterns,
  worktreeFilePatterns,
} from "@codefactory/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useProjectActions } from "@/lib/project-actions";
import { useSnapshot } from "@/lib/queries";
import { SettingsSection } from "./settings-ui";

/** One pattern per line, blank lines dropped. */
const linesOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

function ProjectWorktreeFiles({ project }: { project: Project }) {
  const { setWorktreeFiles } = useProjectActions();
  const saved = worktreeFilePatterns(project);
  const [text, setText] = useState(saved.join("\n"));
  const [saving, setSaving] = useState(false);
  const patterns = linesOf(text);
  const parsed = WorktreeFilePatterns.safeParse(patterns);
  const error = parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the patterns");
  const dirty = !sameList(patterns, saved);
  const isDefault = project.worktreeFiles === undefined;
  const save = async (value: string[] | null) => {
    setSaving(true);
    await setWorktreeFiles(project, value);
    setSaving(false);
  };
  return (
    <div className="space-y-2 border-b border-border px-4 py-3.5 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13px] font-medium">{project.name}</p>
        <span className="text-2xs text-muted-foreground">
          {patterns.length === 0
            ? "Nothing is copied"
            : isDefault && !dirty
              ? "The default"
              : `${patterns.length} ${patterns.length === 1 ? "pattern" : "patterns"}`}
        </span>
      </div>
      <Textarea
        aria-label={`Files to copy into ${project.name}'s new worktrees`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={Math.min(8, Math.max(3, patterns.length + 1))}
        spellCheck={false}
        className="font-mono text-xs"
        placeholder={DEFAULT_WORKTREE_FILES.join("\n")}
      />
      {error && <p className="text-2xs text-status-failed">{error}</p>}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={!dirty || error !== null || saving}
          onClick={() => void save(patterns)}
        >
          Save
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setText(saved.join("\n"))}>
            Cancel
          </Button>
        )}
        {!isDefault && !dirty && (
          <Button
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => {
              setText(DEFAULT_WORKTREE_FILES.join("\n"));
              void save(null);
            }}
          >
            Use the default
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Settings > General: per project, the git-ignored files copied into each new worktree
 * (`Project.worktreeFiles`, §9), such as every app's `.env.local` in a monorepo.
 */
export function WorktreeFilesSettings() {
  const projects = useSnapshot().data?.projects;
  return (
    <SettingsSection
      title="Files to copy into new worktrees"
      description="A new worktree is a fresh checkout, so local files git ignores, such as each app's .env.local, aren't in it. When CodeFactory creates a worktree, it copies the files these patterns match from the project's folder into the same place, before setup runs. One pattern per line: a name alone matches it in every folder (.env.local finds apps/api/.env.local and the one at the root), ** matches any folders, * any part of a name. Only files git ignores are copied, never one the worktree already has. Applies to worktrees created after the change."
    >
      {projects === undefined ? (
        <div className="px-4 py-3.5" role="status" aria-label="Loading projects">
          <Skeleton className="h-4 w-1/3" />
        </div>
      ) : projects.length === 0 ? (
        <p className="px-4 py-3.5 text-2xs text-muted-foreground">
          Add a project to choose this per project.
        </p>
      ) : (
        projects.map((project) => <ProjectWorktreeFiles key={project.id} project={project} />)
      )}
    </SettingsSection>
  );
}
