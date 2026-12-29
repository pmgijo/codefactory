import { randomUUID } from "node:crypto";
import {
  type AdoptStudioIdeasRequest,
  STUDIO_BRAINSTORM_ROUNDS_KEPT,
  type StudioBrainstorm,
  type StudioBrainstormRequest,
  type StudioBrainstormRound,
  type StudioCapability,
  type StudioDoc,
  type StudioEpic,
  type StudioStory,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict, notFound } from "../errors";
import { parseJsonObject } from "./prompts";
import { plainError } from "./repair";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

/** How long the agent may take on one round. */
const BRAINSTORM_TIMEOUT_MS = 180_000;

/** The product strategist (`docs/product-studio.md`) runs every brainstorm. */
const SYSTEM = [
  "You are the product strategist for this product, brainstorming with the person who owns it: the vision, which capabilities matter most, and what to build first.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Answer = z.object({
  answer: z.string().trim().max(8_000).default(""),
  epicTitle: z.string().trim().max(300).default(""),
  ideas: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        summary: z.string().trim().max(4_000).default(""),
        acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).max(12).default([]),
      }),
    )
    .max(12)
    .default([]),
});

type Target = { capability: StudioCapability; epic: StudioEpic | null };

/** The capability (and epic) a brainstorm is about, or null when it's gone from the backlog. */
function findTarget(doc: StudioDoc, kind: "capability" | "epic", id: string): Target | null {
  for (const d of doc.domains) {
    for (const c of d.capabilities) {
      if (kind === "capability" && c.id === id) return { capability: c, epic: null };
      const epic = c.epics.find((e) => e.id === id);
      if (kind === "epic" && epic) return { capability: c, epic };
    }
  }
  return null;
}

const storyLines = (stories: StudioStory[]) =>
  stories.length ? stories.map((s) => `  - ${s.title} (${s.status})`).join("\n") : "  (none)";

function prompt(
  target: Target,
  vision: ReturnType<typeof visionForScan>,
  rounds: StudioBrainstormRound[],
  question: string,
): string {
  const { capability, epic } = target;
  const about = epic
    ? [
        `The epic "${epic.title}" of the capability "${capability.name}".`,
        epic.summary,
        "Its stories:",
        storyLines(epic.stories),
      ]
    : [
        `The capability "${capability.name}" (${capability.state}).`,
        capability.summary,
        capability.gap ? `Gap (${capability.gap.impact} impact): ${capability.gap.line}` : "",
        "Its epics and stories:",
        ...(capability.epics.length
          ? capability.epics.map((e) => `- ${e.title}\n${storyLines(e.stories)}`)
          : ["(none yet)"]),
      ];
  return [
    "Brainstorm with the person about this part of the product, and answer their question.",
    "",
    "Write:",
    '- "answer": your thoughts in a few short paragraphs or "- " bullets: options, risks, what to leave out, what you would ask users. Be concrete and disagree where it helps.',
    '- "ideas": up to six new stories worth adding, each with a "title", a "summary" and 2 to 5 "acceptanceCriteria" a test can check. Skip ideas the existing stories already cover. Leave the list empty when the question asks for none.',
    epic ? "" : '- "epicTitle": a short title for the epic these ideas belong to.',
    "",
    'Answer as {"answer": "...", "epicTitle": "...", "ideas": [{"title": "...", "summary": "...", "acceptanceCriteria": ["..."]}]}.',
    "",
    "## What we're brainstorming",
    ...about,
    "",
    "## Vision",
    vision ? vision.text : "No vision file yet.",
    ...(rounds.length ? ["", "## Earlier in this brainstorm"] : []),
    ...rounds.flatMap((r) => [
      `Q: ${r.question}`,
      `A: ${r.answer}${r.ideas.length ? `\nIdeas: ${r.ideas.map((i) => i.title).join("; ")}` : ""}`,
    ]),
    "",
    "## Question",
    question,
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}

/**
 * Brainstorms on capabilities and epics: the person asks, the utility model answers with
 * thoughts and ideas shaped as stories, and the person adds the ideas they want to the backlog
 * as proposed stories (kept by later scans until they decide).
 */
export class StudioBrainstorms {
  constructor(private readonly studio: StudioService) {}

  private change(
    projectId: string,
    targetId: string,
    f: (b: StudioBrainstorm) => StudioBrainstorm,
  ): void {
    this.studio.update(projectId, (doc) => ({
      ...doc,
      brainstorms: doc.brainstorms.map((b) => (b.target.id === targetId ? f(b) : b)),
    }));
  }

  /** Ask one question; the round fills in when the agent answers. */
  ask(projectId: string, req: StudioBrainstormRequest): StudioView {
    const doc = this.studio.doc(projectId);
    const target = findTarget(doc, req.kind, req.id);
    if (!target) throw notFound(`No ${req.kind} ${req.id}`, "studio_brainstorm_target");
    const job = `brainstorm:${req.id}`;
    if (this.studio.isRunning(projectId, job)) {
      throw conflict("The agent is still answering the last question", "studio_brainstorm_busy");
    }
    const earlier = doc.brainstorms.find((b) => b.target.id === req.id)?.rounds ?? [];
    const round: StudioBrainstormRound = {
      id: randomUUID(),
      question: req.question,
      status: "thinking",
      answer: "",
      epicTitle: "",
      ideas: [],
      error: null,
      askedAt: this.studio.now().toISOString(),
    };
    this.studio.update(projectId, (d) => {
      const has = d.brainstorms.some((b) => b.target.id === req.id);
      const brainstorms = has
        ? d.brainstorms
        : [...d.brainstorms, { target: { kind: req.kind, id: req.id }, rounds: [] }];
      return {
        ...d,
        brainstorms: brainstorms.map((b) =>
          b.target.id === req.id
            ? { ...b, rounds: [...b.rounds, round].slice(-STUDIO_BRAINSTORM_ROUNDS_KEPT) }
            : b,
        ),
      };
    });
    const vision = visionForScan(this.studio.deps.project(projectId));
    const text = prompt(target, vision, earlier, req.question);
    this.studio.runInBackground(projectId, job, () =>
      this.answer(projectId, req.id, round.id, text),
    );
    return this.studio.view(projectId);
  }

  private async answer(projectId: string, targetId: string, roundId: string, text: string) {
    let next: Partial<StudioBrainstormRound>;
    try {
      const reply = await this.studio.complete(projectId, "studio.brainstorm", SYSTEM, text, {
        timeoutMs: BRAINSTORM_TIMEOUT_MS,
      });
      const parsed = Answer.safeParse(parseJsonObject(reply));
      next = parsed.success
        ? {
            status: "done",
            answer: parsed.data.answer,
            epicTitle: parsed.data.epicTitle,
            ideas: parsed.data.ideas.map((i) => ({ ...i, storyId: null })),
          }
        : {
            status: "failed",
            error:
              reply === null
                ? "No agent answered. Check that an agent is installed and signed in (Settings, Agents)."
                : "The agent's answer couldn't be read. Ask again.",
          };
    } catch (error) {
      next = { status: "failed", error: plainError(error) };
    }
    this.change(projectId, targetId, (b) => ({
      ...b,
      rounds: b.rounds.map((r) => (r.id === roundId ? { ...r, ...next } : r)),
    }));
  }

  /** Add ideas from a round as proposed stories: under the epic, or under a new epic. */
  adopt(projectId: string, req: AdoptStudioIdeasRequest): StudioView {
    const doc = this.studio.doc(projectId);
    const brainstorm = doc.brainstorms.find((b) => b.target.id === req.targetId);
    const round = brainstorm?.rounds.find((r) => r.id === req.roundId);
    if (!brainstorm || round?.status !== "done") {
      throw notFound("No finished round to take ideas from", "studio_brainstorm_round");
    }
    const target = findTarget(doc, brainstorm.target.kind, brainstorm.target.id);
    if (!target) throw notFound("That part of the backlog is gone", "studio_brainstorm_target");
    const picked = new Set(req.ideas);
    const added = new Map<number, StudioStory>();
    round.ideas.forEach((idea, i) => {
      if (!picked.has(i) || idea.storyId) return;
      added.set(i, {
        id: randomUUID(),
        title: idea.title,
        summary: idea.summary,
        acceptanceCriteria: idea.acceptanceCriteria,
        status: "proposed",
        issue: null,
        handedAt: null,
        jira: null,
        factoryItemId: null,
        fromBrainstorm: true,
        kind: "story" as const,
        evidence: [],
      });
    });
    if (added.size === 0) return this.studio.view(projectId);
    const stories = [...added.values()];
    const epicId = target.epic?.id ?? randomUUID();
    this.studio.update(projectId, (d) => ({
      ...d,
      domains: d.domains.map((dm) => ({
        ...dm,
        capabilities: dm.capabilities.map((c) => {
          if (c.id !== target.capability.id) return c;
          if (target.epic) {
            return {
              ...c,
              epics: c.epics.map((e) =>
                e.id === epicId ? { ...e, stories: [...e.stories, ...stories] } : e,
              ),
            };
          }
          const epic: StudioEpic = {
            id: epicId,
            title: round.epicTitle || round.question.slice(0, 120),
            summary: "",
            source: { kind: "brainstorm", ref: round.id, label: round.question.slice(0, 300) },
            stories,
            jira: null,
            review: null,
            decision: null,
          };
          return { ...c, epics: [...c.epics, epic] };
        }),
      })),
      brainstorms: d.brainstorms.map((b) =>
        b.target.id !== req.targetId
          ? b
          : {
              ...b,
              rounds: b.rounds.map((r) =>
                r.id !== round.id
                  ? r
                  : {
                      ...r,
                      ideas: r.ideas.map((idea, i) => ({
                        ...idea,
                        storyId: added.get(i)?.id ?? idea.storyId,
                      })),
                    },
              ),
            },
      ),
    }));
    return this.studio.view(projectId);
  }

  /** Clear a brainstorm's rounds (the stories it added stay). */
  clear(projectId: string, targetId: string): StudioView {
    this.studio.update(projectId, (d) => ({
      ...d,
      brainstorms: d.brainstorms.filter((b) => b.target.id !== targetId),
    }));
    return this.studio.view(projectId);
  }
}
