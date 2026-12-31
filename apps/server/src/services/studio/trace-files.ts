import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  capabilityTrace,
  type StudioDoc,
  traceFileName,
  traceMarkdown,
} from "@codefactory/contracts";
import { writeFileAtomicSync } from "../../replace-file";
import { readInventory } from "./legacy-files";
import type { StudioService } from "./studio-service";

export const TRACE_DIR = join(".codefactory", "studio", "trace");

/**
 * Each capability's trace from the old app to the new one, as a markdown file next to the app
 * (`.codefactory/studio/trace/<name>.md`), so the team and any agent can follow it without
 * Studio. Written after matching and after each compare, from what was read and compared; only
 * capabilities with old-app features matched get one, and files of ones that lost theirs go.
 */
export function writeTraces(projectPath: string, doc: StudioDoc): number {
  if (!existsSync(projectPath)) return 0;
  const inventory = readInventory(projectPath);
  const dir = join(projectPath, TRACE_DIR);
  if (inventory.length === 0 && !existsSync(dir)) return 0;
  const names = new Set<string>();
  for (const d of doc.domains)
    for (const c of d.capabilities) {
      const t = capabilityTrace({
        capability: c,
        area: d.name,
        inventory,
        parity: doc.parity.find((p) => p.capabilityId === c.id),
        evidence: doc.evidence,
        profiles: doc.appProfiles,
        asIs: doc.codebase?.asIs ?? [],
        sameSystems: doc.sameSystems,
      });
      if (t.features.length === 0) continue;
      let name = traceFileName(c.name);
      for (let n = 2; names.has(name); n++) name = traceFileName(`${c.name} ${n}`);
      names.add(name);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, name);
      const text = traceMarkdown(t);
      if (!existsSync(file) || readFileSync(file, "utf8") !== text) writeFileAtomicSync(file, text);
    }
  if (existsSync(dir))
    for (const f of readdirSync(dir))
      if (f.endsWith(".md") && !names.has(f)) rmSync(join(dir, f), { force: true });
  return names.size;
}

/** Write the traces for a project on disk; a trace that can't be written never stops the work. */
export function keepTraces(studio: StudioService, projectId: string): void {
  try {
    const project = studio.deps.project(projectId);
    writeTraces(project.path, studio.doc(projectId));
  } catch {
    // The trace is a convenience copy; Studio shows the same from its own record.
  }
}
