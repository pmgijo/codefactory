import type {
  StudioDoc,
  StudioEpic,
  StudioReview,
  StudioSpecialist,
  StudioSpecialistNote,
  StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict, notFound } from "../errors";
import { codeOutline } from "./material";
import { parseJsonObject } from "./prompts";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

/** How long each specialist may take. */
const REVIEW_TIMEOUT_MS = 180_000;
/** How much of all the sources together a specialist reads. */
const SOURCES_MAX = 60_000;

/** Who each specialist is, and what they read beside the epic. */
export const SPECIALISTS: Record<
  StudioSpecialist,
  { who: string; lens: string; reads: "sources" | "code" | "none" }
> = {
  experience: {
    who: "a customer experience designer",
    lens: "how a borrower, broker or loan officer would actually use this: the steps, what they see, where they would get stuck, and what is missing for them to finish their job",
    reads: "sources",
  },
  policy: {
    who: "a policy and risk expert at a bank",
    lens: "credit policy, procedures, regulation and security standards: whether each story follows the sources, which clause it relies on, and what it breaks or leaves out. Name the clause or source for every point, and say plainly when the sources don't cover something",
    reads: "sources",
  },
  codebase: {
    who: "a codebase analyst",
    lens: "what the code already does: whether the stories repeat work that exists, depend on parts that are missing, or are bigger than one pull request each",
    reads: "code",
  },
  users: {
    who: "a panel of the product's users, as the procedures in the sources describe them (for example a loan officer and a credit assessor)",
    lens: "walking through the stories as each person in turn, doing their daily work: what breaks their process, what they would ask for, and what they would never use",
    reads: "sources",
  },
};

const Answer = z.object({
  verdict: z.enum(["agree", "concern", "object"]),
  line: z.string().trim().min(1).max(500),
  points: z.array(z.string().trim().min(1).max(1_000)).max(8).default([]),
});

function epicText(doc: StudioDoc, epic: StudioEpic): string {
  const cap = doc.domains
    .flatMap((d) => d.capabilities.map((c) => ({ d, c })))
    .find(({ c }) => c.epics.some((e) => e.id === epic.id));
  return [
    cap ? `Capability: ${cap.d.name} › ${cap.c.name} (${cap.c.state})` : "",
    cap?.c.gap ? `Gap (${cap.c.gap.impact} impact): ${cap.c.gap.line}` : "",
    `Epic: ${epic.title}`,
    epic.summary,
    epic.source.label ? `Source: ${epic.source.label}` : "",
    "Stories:",
    ...epic.stories.map(
      (s, i) =>
        `${i + 1}. ${s.title} (${s.status})${s.summary ? `: ${s.summary}` : ""}${s.acceptanceCriteria.map((c) => `\n   - ${c}`).join("")}`,
    ),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Specialist review: four of Studio's specialists (experience, policy and risk, codebase, and
 * synthetic users) each read an epic from their angle, side by side, and say whether they agree,
 * have a concern or object. Their notes are shown as they are, disagreements included.
 */
export class StudioSpecialists {
  constructor(private readonly studio: StudioService) {}

  private setReview(projectId: string, epicId: string, review: StudioReview): void {
    this.studio.update(projectId, (doc) => ({
      ...doc,
      domains: doc.domains.map((d) => ({
        ...d,
        capabilities: d.capabilities.map((c) => ({
          ...c,
          epics: c.epics.map((e) => (e.id === epicId ? { ...e, review } : e)),
        })),
      })),
    }));
  }

  /** Ask the specialists about an epic; the review fills in when they've all answered. */
  review(projectId: string, epicId: string): StudioView {
    const doc = this.studio.doc(projectId);
    const epic = doc.domains
      .flatMap((d) => d.capabilities.flatMap((c) => c.epics))
      .find((e) => e.id === epicId);
    if (!epic) throw notFound(`No epic ${epicId}`, "studio_epic_not_found");
    const job = `review:${epicId}`;
    if (this.studio.isRunning(projectId, job)) {
      throw conflict("The specialists are still reviewing this epic", "studio_review_running");
    }
    const startedAt = this.studio.now().toISOString();
    this.setReview(projectId, epicId, {
      status: "reviewing",
      startedAt,
      notes: [],
      missing: [],
      error: null,
    });
    const project = this.studio.deps.project(projectId);
    const vision = visionForScan(project);
    const sources = this.studio.scans
      .readSources(projectId, doc)
      .map((s) => `### ${s.title}\n${s.text || "(couldn't be read)"}`)
      .join("\n\n")
      .slice(0, SOURCES_MAX);
    const outline = codeOutline(project.path);
    const context = {
      epic: epicText(doc, epic),
      vision: vision?.text ?? "No vision file yet.",
      sources: sources || "No sources added.",
      code: [outline.readme && `README:\n${outline.readme}`, outline.paths.join("\n")]
        .filter(Boolean)
        .join("\n\n"),
    };
    this.studio.runInBackground(projectId, job, () =>
      this.run(projectId, epicId, startedAt, context),
    );
    return this.studio.view(projectId);
  }

  private async run(
    projectId: string,
    epicId: string,
    startedAt: string,
    context: { epic: string; vision: string; sources: string; code: string },
  ): Promise<void> {
    const names = Object.keys(SPECIALISTS) as StudioSpecialist[];
    const answers = await Promise.all(
      names.map(async (name): Promise<StudioSpecialistNote | null> => {
        const s = SPECIALISTS[name];
        const prompt = [
          `You are ${s.who}, reviewing an epic for a software product before it is built.`,
          `Look only at ${s.lens}.`,
          "Be concrete and short. Disagree when you see a problem; don't soften it.",
          "",
          'Answer as {"verdict": "agree" | "concern" | "object", "line": "one sentence the product owner reads first", "points": ["up to five specific points, each naming the story by its number"]}.',
          "",
          "## The epic",
          context.epic,
          "",
          "## Vision",
          context.vision,
          ...(s.reads === "sources" ? ["", "## Sources", context.sources] : []),
          ...(s.reads === "code" ? ["", "## Code outline", context.code] : []),
        ].join("\n");
        try {
          const text = await this.studio.complete(
            projectId,
            `studio.review.${name}`,
            "Answer with one JSON object and nothing else.",
            prompt,
            { timeoutMs: REVIEW_TIMEOUT_MS },
          );
          const parsed = Answer.safeParse(parseJsonObject(text));
          return parsed.success ? { specialist: name, ...parsed.data } : null;
        } catch (error) {
          this.studio.deps.log?.(`studio: ${name} review of ${epicId}: ${String(error)}`);
          return null;
        }
      }),
    );
    const notes = answers.filter((a): a is StudioSpecialistNote => a !== null);
    const missing = names.filter((_, i) => answers[i] === null);
    this.setReview(projectId, epicId, {
      status: notes.length > 0 ? "done" : "failed",
      startedAt,
      notes,
      missing,
      error:
        notes.length > 0
          ? null
          : "No specialist answered. Check that an agent is installed and signed in (Settings, Agents).",
    });
  }
}
