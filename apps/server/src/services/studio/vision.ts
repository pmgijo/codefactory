import { statSync } from "node:fs";
import {
  type Project,
  type StudioGoal,
  type StudioView,
  type StudioVisionDraft,
  visionForReading,
  visionSectionCount,
} from "@codefactory/contracts";
import { badRequest, conflict } from "../errors";
import { readVision, visionFile as visionFilePath, writeVision } from "../factory/vision";
import { VISION_SYSTEM, type VisionSource, visionMarkdown, visionPrompt } from "./prompts";
import type { StudioService } from "./studio-service";
import { saidInTalk, talkBusy } from "./vision-talk";

/** How long the agent may take to draft the vision. */
const VISION_TIMEOUT_MS = 120_000;

/** The project's vision file as Product Studio reads it: path, whether it exists, its goals. */
export function visionFile(project: Project): {
  path: string;
  exists: boolean;
  contents: string;
  goals: StudioGoal[];
  qualityBar: string[];
  changedAt: string | null;
} {
  const v = readVision(project);
  let changedAt: string | null = null;
  try {
    if (v.exists) changedAt = statSync(visionFilePath(project)).mtime.toISOString();
  } catch {
    // Gone between reading and looking: no time to tell.
  }
  return {
    changedAt,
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

/**
 * What a scan reads of the vision: its text and goals, or null while there's no file. The goals,
 * out of scope, quality bar and protected areas are always read whole; only background is cut.
 */
export function visionForScan(project: Project): { text: string; goals: StudioGoal[] } | null {
  const v = visionFile(project);
  return v.exists ? { text: visionForReading(v.contents).text, goals: v.goals } : null;
}

/**
 * The vision is the project's vision file (`.codefactory/VISION.md`, §10.1), the same one the
 * factory checks work against. Studio adds a way to write it: the person's paragraph or brainstorm
 * (`vision-talk.ts`) and the file as it stands go to the utility model, which drafts the whole file; the person reviews the
 * draft in the vision editor and saves it there, which is the approval. Then the draft goes.
 */
export class StudioVision {
  constructor(private readonly studio: StudioService) {}

  private setDraft(projectId: string, draft: StudioVisionDraft | null): void {
    this.studio.update(projectId, (doc) => ({ ...doc, vision: { ...doc.vision, draft } }));
  }

  /**
   * Save the vision from Studio: the file on this computer only (never a pull request), keeping
   * what it was for one step of Undo. A save that would leave a vision with sections with none is
   * refused, and the file stays as it was.
   */
  save(projectId: string, contents: string): StudioView {
    const project = this.studio.deps.project(projectId);
    const was = readVision(project);
    if (!contents.trim())
      throw badRequest("The vision can't be saved empty", "studio_vision_empty");
    if (was.exists && visionSectionCount(was.contents) > 0 && visionSectionCount(contents) === 0)
      throw badRequest(
        `This would leave the vision with no sections (it has ${visionSectionCount(was.contents)}). Sections start with "## ". Nothing was saved.`,
        "studio_vision_no_sections",
      );
    writeVision(project, contents);
    if (was.exists && was.contents !== contents) {
      const at = this.studio.now().toISOString();
      this.studio.update(projectId, (doc) => ({
        ...doc,
        vision: { ...doc.vision, previous: { contents: was.contents, at } },
      }));
    }
    return this.studio.view(projectId);
  }

  /** Put back the vision as it was before the last save from Studio. */
  undoSave(projectId: string): StudioView {
    const prev = this.studio.doc(projectId).vision.previous;
    if (!prev) throw conflict("There's no earlier save to go back to", "studio_vision_no_undo");
    writeVision(this.studio.deps.project(projectId), prev.contents);
    this.studio.update(projectId, (doc) => ({ ...doc, vision: { ...doc.vision, previous: null } }));
    return this.studio.view(projectId);
  }

  /** Start drafting from a paragraph; the draft fills in when the agent answers. */
  draft(projectId: string, paragraph: string): StudioView {
    return this.start(projectId, { from: "paragraph", text: paragraph });
  }

  /** Start drafting from the brainstorm so far. */
  draftFromTalk(projectId: string): StudioView {
    const talk = this.studio.doc(projectId).vision.talk;
    if (!talk?.turns.length) {
      throw badRequest("Say something in the brainstorm first", "studio_vision_talk_empty");
    }
    if (talkBusy(talk)) {
      throw conflict("The agent is still answering", "studio_vision_talk_busy");
    }
    return this.start(projectId, { from: "talk", text: saidInTalk(talk) });
  }

  private start(projectId: string, source: VisionSource): StudioView {
    if (this.studio.isRunning(projectId, "vision")) {
      throw conflict("The agent is already drafting the vision", "studio_vision_drafting");
    }
    this.studio.doc(projectId);
    this.setDraft(projectId, {
      from: source.from,
      paragraph: source.from === "paragraph" ? source.text : "",
      contents: "",
      status: "drafting",
      error: null,
      updatedAt: this.studio.now().toISOString(),
    });
    this.studio.runInBackground(projectId, "vision", () => this.write(projectId, source));
    return this.studio.view(projectId);
  }

  private async write(projectId: string, source: VisionSource): Promise<void> {
    const at = () => this.studio.now().toISOString();
    const { from } = source;
    const paragraph = from === "paragraph" ? source.text : "";
    const failed = (error: string): StudioVisionDraft => ({
      from,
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
        visionPrompt(source, current),
        { timeoutMs: VISION_TIMEOUT_MS },
      );
      const contents = visionMarkdown(text);
      draft =
        text === null
          ? failed(
              "No agent answered. Check that an agent is installed and signed in (Settings, Agents).",
            )
          : contents && /^##\s+goals/im.test(contents)
            ? { from, paragraph, contents, status: "ready", error: null, updatedAt: at() }
            : failed("The agent's answer wasn't a vision file. Try again.");
    } catch (error) {
      draft = failed(String(error));
    }
    // Only if the person hasn't discarded this draft meanwhile; no other starts while this runs.
    if (this.studio.doc(projectId).vision.draft?.status !== "drafting") return;
    this.setDraft(projectId, draft);
    if (draft.status === "ready") this.studio.goalCheck.maybeStart(projectId, draft.contents);
  }

  /** Drop the draft: after the file is saved, or when the person doesn't want it. */
  discard(projectId: string): StudioView {
    this.studio.doc(projectId);
    this.setDraft(projectId, null);
    return this.studio.view(projectId);
  }
}
