import type {
  SaveStudioVisionRequest,
  StudioDoc,
  StudioGoal,
  StudioView,
  StudioVisionDraft,
} from "@codefactory/contracts";
import { conflict } from "../errors";
import { parseJsonObject, VISION_SYSTEM, VisionAnswer, visionPrompt } from "./prompts";
import type { StudioService } from "./studio-service";

/** How long the agent may take to draft a vision. */
const VISION_TIMEOUT_MS = 120_000;

const goalIds = (goals: Omit<StudioGoal, "id">[]): StudioGoal[] =>
  goals.map((g, i) => ({ ...g, id: `g${i + 1}` }));

/**
 * The vision: a paragraph goes to the utility model, which drafts a statement and goals; the
 * person edits the draft and approves it as the next numbered version.
 */
export class StudioVision {
  constructor(private readonly studio: StudioService) {}

  private setDraft(doc: StudioDoc, draft: StudioVisionDraft | null): StudioDoc {
    return { ...doc, vision: { ...doc.vision, draft } };
  }

  /** Start drafting from a paragraph; the draft fills in when the agent answers. */
  draft(projectId: string, paragraph: string): StudioView {
    if (this.studio.isRunning(projectId, "vision")) {
      throw conflict("The agent is already drafting the vision", "studio_vision_drafting");
    }
    const at = this.studio.now().toISOString();
    this.studio.update(projectId, (doc) =>
      this.setDraft(doc, {
        paragraph,
        statement: "",
        goals: [],
        status: "drafting",
        error: null,
        updatedAt: at,
      }),
    );
    this.studio.runInBackground(projectId, "vision", () => this.write(projectId, paragraph));
    return this.studio.view(projectId);
  }

  private async write(projectId: string, paragraph: string): Promise<void> {
    let draft: StudioVisionDraft;
    const at = () => this.studio.now().toISOString();
    try {
      const text = await this.studio.deps.complete(
        "studio.vision",
        VISION_SYSTEM,
        visionPrompt(paragraph),
        {
          timeoutMs: VISION_TIMEOUT_MS,
        },
      );
      const answer = VisionAnswer.safeParse(parseJsonObject(text));
      draft = answer.success
        ? {
            paragraph,
            statement: answer.data.statement,
            goals: goalIds(answer.data.goals),
            status: "ready",
            error: null,
            updatedAt: at(),
          }
        : {
            paragraph,
            statement: "",
            goals: [],
            status: "failed",
            error:
              text === null
                ? "No agent answered. Check that an agent is installed and signed in (Settings, Agents)."
                : "The agent's answer couldn't be read. Try again.",
            updatedAt: at(),
          };
    } catch (error) {
      draft = {
        paragraph,
        statement: "",
        goals: [],
        status: "failed",
        error: String(error),
        updatedAt: at(),
      };
    }
    // Only if the person hasn't discarded or replaced this draft meanwhile.
    this.studio.update(projectId, (doc) =>
      doc.vision.draft?.status === "drafting" && doc.vision.draft.paragraph === paragraph
        ? this.setDraft(doc, draft)
        : doc,
    );
  }

  /** The person's edits to the draft. A failed draft becomes one they write themselves. */
  save(projectId: string, req: SaveStudioVisionRequest): StudioView {
    const doc = this.studio.doc(projectId);
    const draft = doc.vision.draft;
    if (!draft) throw conflict("There's no draft to change", "studio_no_draft");
    if (draft.status === "drafting") {
      throw conflict("Wait for the agent to finish the draft", "studio_vision_drafting");
    }
    this.studio.update(projectId, (d) =>
      this.setDraft(d, {
        ...draft,
        statement: req.statement,
        goals: req.goals,
        status: "ready",
        error: null,
        updatedAt: this.studio.now().toISOString(),
      }),
    );
    return this.studio.view(projectId);
  }

  discard(projectId: string): StudioView {
    this.studio.update(projectId, (doc) => this.setDraft(doc, null));
    return this.studio.view(projectId);
  }

  /** A new draft from the vision in force, to change it. */
  edit(projectId: string): StudioView {
    const current = this.studio.doc(projectId).vision.versions.at(-1);
    if (!current) throw conflict("There's no approved vision to change", "studio_no_vision");
    this.studio.update(projectId, (doc) =>
      this.setDraft(doc, {
        paragraph: current.paragraph,
        statement: current.statement,
        goals: current.goals,
        status: "ready",
        error: null,
        updatedAt: this.studio.now().toISOString(),
      }),
    );
    return this.studio.view(projectId);
  }

  /** Approve the draft as the next version. */
  approve(projectId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const draft = doc.vision.draft;
    if (draft?.status !== "ready") {
      throw conflict("There's no finished draft to approve", "studio_no_draft");
    }
    if (!draft.statement.trim() || draft.goals.length === 0) {
      throw conflict(
        "A vision needs a statement and at least one goal",
        "studio_vision_incomplete",
      );
    }
    const version = (doc.vision.versions.at(-1)?.version ?? 0) + 1;
    this.studio.update(projectId, (d) => ({
      ...d,
      vision: {
        draft: null,
        versions: [
          ...d.vision.versions,
          {
            version,
            statement: draft.statement,
            goals: draft.goals,
            paragraph: draft.paragraph,
            approvedAt: this.studio.now().toISOString(),
          },
        ],
      },
    }));
    return this.studio.view(projectId);
  }
}
