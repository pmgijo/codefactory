import type { LoadedAgentConfig, LoadedProviderFile } from "@codefactory/contracts";
import type { LoadedRow } from "./loaded-hooks";

/**
 * What's loaded beyond the files CodeFactory edits (§12.4): another provider's own files, what
 * the agent reported without a file here, its plugins, and how the list was made.
 */

/** Another provider's file: read-only, named by its path (or skill/agent name). */
export const providerFileRow = (f: LoadedProviderFile): LoadedRow => ({
  key: f.absolutePath,
  label: f.kind === "skill" || f.kind === "subagent" ? f.name : f.displayPath,
  detail: f.kind === "rule" ? `${f.scope} · rule` : f.scope,
  title: f.absolutePath,
});

/** A skill or subagent the agent reported loading that no file here accounts for. */
export const reportedRow = (name: string): LoadedRow => ({
  key: `reported:${name}`,
  label: name,
  detail: "reported",
  title:
    "The agent reported loading this when the session started. No file for it is in this project or your home folder: it comes from a plugin, an organisation's synced set, or is built into the agent.",
});

export const pluginRow = (p: { name: string; path: string }): LoadedRow => ({
  key: `plugin:${p.name}`,
  label: p.name,
  detail: "plugin",
  ...(p.path ? { title: p.path } : {}),
});

/** Another provider's files of the given kinds. */
export function providerFilesOf(
  d: LoadedAgentConfig | undefined,
  kinds: LoadedProviderFile["kind"][],
): LoadedRow[] {
  return (d?.providerFiles ?? []).filter((f) => kinds.includes(f.kind)).map(providerFileRow);
}

/** One line on where the list comes from, so a list read from files isn't taken as the agent's. */
export function basisLine(d: LoadedAgentConfig): string {
  if (d.basis === "files") {
    return "Found from this provider's files: it doesn't report what it loads, so this is where it reads, not what it read.";
  }
  return "As the agent reported it when the session started, matched with the files here.";
}

/** Files not committed to git aren't in a session's worktree, so its agent never sees them. */
export const WORKTREE_NOTE =
  "Only committed files are in a session's worktree: anything uncommitted in your checkout isn't loaded.";
