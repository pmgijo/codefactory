import type { Project, StudioGoal, StudioView, StudioVisionDraft } from "@codefactory/contracts";
import { conflict } from "../errors";
import { readVision } from "../factory/vision";
import { VISION_SYSTEM, visionMarkdown, visionPrompt } from "./prompts";
import type { StudioService } from "./studio-service";

/** How long the agent may take to draft the vision. */
const VISION_TIMEOUT_MS = 120_000;
/** How much of the vision file a scan reads. */
const VISION_TEXT_MAX = 8_000;

/** The project's vision file as Product Studio reads it: path, whether it exists, its goals. */
export function visionFile(project: Project): {
  path: string;
  exists: boolean;
  contents: string;
  goals: StudioGoal[];
  qualityBar: string[];
} {
  const v = readVision(project);
  return {
    path: v.path,
    exists: v.exists,
    contents: v.contents,
    // A missing file reads as the template, whose goals are only prompts.
    goals: v.exists
      ? v.parsed.goals.map((title, i) => ({ id: `g${i + 1}`, title: title.slice(0, 1_000) }))
      : [],
    qualityBar: v.exists ? v.parsed.qualityBar : [],
  };
}

/** What a scan reads of the vision: its text and goals, or null while there's no file. */
export function visionForScan(project: Project): { text: string; goals: StudioGoal[] } | null {
  const v = visionFile(project);
  return v.exists ? { text: v.contents.slice(0, VISION_TEXT_MAX), goals: v.goals } : null;
}

/**
 * The vision is the project's vision file (`.codefactory/VISION.md`, §10.1), the same one the
 * factory checks work against. Studio adds a way to write it: the person's paragraph and the
 * file as it stands go to the utility model, which drafts the whole file; the person reviews the
 * draft in the vision editor and saves it there, which is the approval. Then the draft goes.
 */
export class StudioVision {
  constructor(private readonly studio: StudioService) {}

  private setDraft(projectId: string, draft: StudioVisionDraft | null): void {
    this.studio.update(projectId, (doc) => ({ ...doc, vision: { draft } }));
  }

  /** Start drafting from a paragraph; the draft fills in when the agent answers. */
  draft(projectId: string, paragraph: string): StudioView {
    if (this.studio.isRunning(projectId, "vision")) {
      throw conflict("The agent is already drafting the vision", "studio_vision_drafting");
    }
    this.studio.doc(projectId);
    this.setDraft(projectId, {
      paragraph,
      contents: "",
      status: "drafting",
      error: null,
      updatedAt: this.studio.now().toISOString(),
    });
    this.studio.runInBackground(projectId, "vision", () => this.write(projectId, paragraph));
    return this.studio.view(projectId);
  }

  private async write(projectId: string, paragraph: string): Promise<void> {
    const at = () => this.studio.now().toISOString();
    const failed = (error: string): StudioVisionDraft => ({
      paragraph,
      contents: "",
      status: "failed",
      error,
      updatedAt: at(),
    });
    let draft: StudioVisionDraft;
    try {
      const current = visionFile(this.studio.deps.project(projectId));
      const text = await this.studio.complete(
        projectId,
        "studio.vision",
        VISION_SYSTEM,
        visionPrompt(paragraph, current),
        { timeoutMs: VISION_TIMEOUT_MS },
      );
      const contents = visionMarkdown(text);
      draft =
        text === null
          ? failed(
              "No agent answered. Check that an agent is installed and signed in (Settings, Agents).",
            )
          : contents && /^##\s+goals/im.test(contents)
            ? { paragraph, contents, status: "ready", error: null, updatedAt: at() }
            : failed("The agent's answer wasn't a vision file. Try again.");
    } catch (error) {
      draft = failed(String(error));
    }
    // Only if the person hasn't discarded or replaced this draft meanwhile.
    this.studio.update(projectId, (doc) =>
      doc.vision.draft?.status === "drafting" && doc.vision.draft.paragraph === paragraph
        ? { ...doc, vision: { draft } }
        : doc,
    );
  }

  /** Drop the draft: after the file is saved, or when the person doesn't want it. */
  discard(projectId: string): StudioView {
    this.studio.doc(projectId);
    this.setDraft(projectId, null);
    return this.studio.view(projectId);
  }
}
