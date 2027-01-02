import { parseVision, type StudioGoalCheck, type StudioView } from "@codefactory/contracts";
import { z } from "zod";
import { badRequest, conflict } from "../errors";
import { askJson } from "./ask";
import { someText, text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";
import { changedGoals, draftSource } from "./vision-words";

const JOB = "vision-check";
/** Goals judged in one check. */
const GOALS_MAX = 60;

const Answer = z.object({
  goals: upTo(
    z.object({
      id: someText(20),
      clear: z.boolean(),
      why: text(600).default(""),
      better: upTo(someText(600), 5).default([]),
    }),
    GOALS_MAX,
  ),
});

function prompt(contents: string, goals: string[]): string {
  return [
    "Below is a product's vision, then its goals. For each goal, say whether it is clear enough to check: could two people reading the product's code, without asking anyone, agree on whether it is met?",
    "",
    '- "clear": true when it says who can do what, or what must hold. It need not have a number, name a screen, or cover every detail.',
    '- "why", when it isn\'t clear: what it leaves open, in one plain sentence.',
    '- "better", when it isn\'t clear: one to four goals that together say what it means here, from the rest of the vision and what such a product needs. Where only the owner knows a fact, such as a number or a name, leave a blank to fill in, like [how many days].',
    "",
    'Answer as {"goals": [{"id": "g1", "clear": true, "why": "", "better": []}]}, one for each goal.',
    "",
    "# Vision",
    contents.slice(0, 20_000),
    "",
    "# Goals",
    ...goals.map((g, i) => `[g${i + 1}] ${g}`),
  ].join("\n");
}

/**
 * Tells the person which goals are too general for the gap analysis to compare the code with and,
 * while a draft waits, which say something they didn't.
 */
export class StudioGoalCheckWork {
  constructor(private readonly studio: StudioService) {}

  private set(projectId: string, check: StudioGoalCheck): void {
    this.studio.update(projectId, (doc) => ({ ...doc, vision: { ...doc.vision, check } }));
  }

  /** Check the goals of this Markdown: the saved file, or what is in the editor. */
  start(projectId: string, contents: string): StudioView {
    if (this.studio.isRunning(projectId, JOB)) {
      throw conflict("The goals are already being checked", "studio_vision_checking");
    }
    if (!this.maybeStart(projectId, contents)) {
      throw badRequest("The vision has no goals to check yet", "studio_vision_no_goals");
    }
    return this.studio.view(projectId);
  }

  /** The same without an error when there is nothing to check or a check runs already. */
  maybeStart(projectId: string, contents: string): boolean {
    const goals = [...new Set(parseVision(contents).goals)].slice(0, GOALS_MAX);
    if (goals.length === 0 || this.studio.isRunning(projectId, JOB)) return false;
    this.set(projectId, {
      status: "checking",
      checked: [],
      vague: [],
      changed: null,
      error: null,
      at: this.studio.now().toISOString(),
    });
    return this.studio.runInBackground(projectId, JOB, () => this.run(projectId, contents, goals));
  }

  private async run(projectId: string, contents: string, goals: string[]): Promise<void> {
    const at = () => this.studio.now().toISOString();
    const failed = (error: string): StudioGoalCheck => ({
      status: "failed",
      checked: [],
      vague: [],
      changed: null,
      error,
      at: at(),
    });
    let check: StudioGoalCheck;
    try {
      const source = draftSource(this.studio.doc(projectId));
      const before = visionForScan(this.studio.deps.project(projectId))?.text ?? "";
      const comparing = source
        ? changedGoals(this.studio, projectId, source, goals, before).catch(() => null)
        : null;
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.vision-check",
        "You check whether a product's goals are specific enough to act on. Answer with one JSON object and nothing else.",
        prompt(contents, goals),
        Answer,
      );
      const changed = await comparing;
      if (asked.ok) {
        const byId = new Map(asked.data.goals.map((g) => [g.id, g]));
        const judged = goals.flatMap((goal, i) => {
          const said = byId.get(`g${i + 1}`);
          return said ? [{ goal, ...said }] : [];
        });
        check = {
          status: "done",
          checked: judged.map((g) => g.goal),
          vague: judged
            .filter((g) => !g.clear)
            .map(({ goal, why, better }) => ({ goal, why, better })),
          changed,
          error: null,
          at: at(),
        };
      } else check = { ...failed(asked.error), changed };
    } catch (error) {
      check = failed(String(error));
    }
    this.set(projectId, check);
  }
}
