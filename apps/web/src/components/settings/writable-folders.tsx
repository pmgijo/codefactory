import { type Project, WritableFolders } from "@codefactory/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useProjectActions } from "@/lib/project-actions";
import { useSnapshot } from "@/lib/queries";
import { SettingsSection } from "./settings-ui";

/** One folder per line, blank lines dropped. */
const linesOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

function ProjectWritableFolders({ project }: { project: Project }) {
  const { setWritableFolders } = useProjectActions();
  const saved = project.writableFolders ?? [];
  const [text, setText] = useState(saved.join("\n"));
  const [saving, setSaving] = useState(false);
  const folders = linesOf(text);
  const parsed = WritableFolders.safeParse(folders);
  const error = parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the folders");
  const dirty = !sameList(folders, saved);
  const hasCheckout = folders.includes(project.path);
  const save = async (value: string[]) => {
    setSaving(true);
    const ok = await setWritableFolders(project, value);
    setSaving(false);
    return ok;
  };
  return (
    <div className="space-y-2 border-b border-border px-4 py-3.5 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13px] font-medium">{project.name}</p>
        <span className="text-2xs text-muted-foreground">
          {saved.length === 0
            ? "Only each session's own worktree"
            : `${saved.length} extra ${saved.length === 1 ? "folder" : "folders"}`}
        </span>
      </div>
      <Textarea
        aria-label={`Extra folders ${project.name}'s agents may write to`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={Math.min(6, Math.max(2, folders.length + 1))}
        spellCheck={false}
        className="font-mono text-xs"
        placeholder={project.path}
      />
      {error && <p className="text-2xs text-status-failed">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!dirty || error !== null || saving}
          onClick={() => void save(folders)}
        >
          Save
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setText(saved.join("\n"))}>
            Cancel
          </Button>
        )}
        {!hasCheckout && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setText([...folders, project.path].join("\n"))}
          >
            Add the project's checkout
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Settings > General: per project, extra folders its agent sessions may write to under Auto and
 * Full as if inside their own worktree (`Project.writableFolders`, §11.2).
 */
export function WritableFoldersSettings() {
  const projects = useSnapshot().data?.projects;
  return (
    <SettingsSection
      title="Extra folders agents may write to"
      description="Each agent session works in its own worktree, and Auto and Full still ask before anything that writes outside it, such as merging a branch into the project's own checkout. Folders listed here count as the session's own under Auto and Full, so those commands and edits run without asking. Supervised still asks for everything, and CodeFactory's own data folder, secrets files and agent logins still ask wherever they are. One absolute folder path per line; your whole home folder and CodeFactory's data folder can't be added. Applies to sessions started or resumed after the change."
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
        projects.map((project) => <ProjectWritableFolders key={project.id} project={project} />)
      )}
    </SettingsSection>
  );
}
