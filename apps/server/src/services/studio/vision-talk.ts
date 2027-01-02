import { randomUUID } from "node:crypto";
import {
  STUDIO_VISION_TURNS_MAX,
  type StudioCodeClue,
  type StudioDoc,
  type StudioView,
  type StudioVisionIdeaAnswer,
  type StudioVisionTalk,
  StudioVisionTopic,
  type StudioVisionTurn,
} from "@codefactory/contracts";
import { z } from "zod";
import { badRequest, conflict, notFound } from "../errors";
import { askJson } from "./ask";
import { codeClues } from "./code-clues";
import { someText, text, upTo } from "./lenient";
import { plainError } from "./repair";
import type { StudioService } from "./studio-service";
import { visionForScan } from "./vision";

/** Each turn is its own job, so one that ends after "start over" can't be taken for a newer one. */
export const talkJob = (turnId: string) => `vision-talk:${turnId}`;

/** Whether the agent's reply is still awaited (a turn nothing works on reads as failed). */
export const talkBusy = (talk: StudioVisionTalk | null) =>
  talk?.turns.some((t) => t.status === "thinking") ?? false;

const SYSTEM = [
  "You are a product strategist helping the person who owns a product work out what they want it to become, in conversation.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Reply = z.object({
  reply: text(4_000).default(""),
  question: text(1_000).default(""),
  /** The clue the question is about, by its id. */
  about: text(20).nullish(),
  ideas: upTo(
    z.union([
      someText(600).transform((t) => ({ text: t, about: null })),
      z.object({ text: someText(600), about: text(20).nullish() }),
    ]),
    4,
  ).default([]),
  covered: upTo(StudioVisionTopic, 6).default([]),
});

const ANSWERED: Record<StudioVisionIdeaAnswer, string> = {
  open: "not answered yet",
  yes: "the person said yes",
  no: "the person said no",
  later: "the person said not now",
};

/** The conversation as text: what was said, asked and suggested, with the person's answers. */
export function talkText(talk: StudioVisionTalk): string {
  return talk.turns
    .flatMap((t) => [
      `Person: ${t.said}`,
      ...(t.reply || t.question ? [`You: ${[t.reply, t.question].filter(Boolean).join(" ")}`] : []),
      ...t.ideas.map((i) => `  Suggested: ${i.text} (${ANSWERED[i.answer]})`),
    ])
    .join("\n");
}

/**
 * The same for writing the vision and checking it: only what the person said, the questions they
 * answered and the suggestions with their answers. The agent's own summing up is left out, or a
 * reading of its own ("requests for books that are out") ends up in the vision as theirs.
 */
export function saidInTalk(talk: StudioVisionTalk): string {
  return talk.turns
    .flatMap((t, i) => {
      const asked = talk.turns[i - 1]?.question;
      return [
        ...(asked ? [`Asked: ${asked}`] : []),
        `Person: ${t.said}`,
        ...t.ideas.map((x) => `  Suggested: ${x.text} (${ANSWERED[x.answer]})`),
      ];
    })
    .join("\n");
}

const PROJECT: Record<string, string> = {
  modernise:
    "This project replaces an old app people use today. What the old app does is read separately, so ask what should change, be dropped or be added rather than having them list it all.",
  improve: "This project improves an app people already use.",
  new: "This is a new product; nothing exists yet.",
};

/** The clues not raised yet, each with the id the agent names it by. */
export function cluesLeft(
  talk: StudioVisionTalk,
  clues: StudioCodeClue[],
): Map<string, StudioCodeClue> {
  const key = (c: StudioCodeClue) => `${c.at} ${c.says}`;
  const raised = new Set(
    talk.turns
      .flatMap((t) => [t.clue, ...t.ideas.map((i) => i.clue)])
      .flatMap((c) => (c ? [key(c)] : [])),
  );
  return new Map(clues.filter((c) => !raised.has(key(c))).map((c, i) => [`C${i + 1}`, c]));
}

function prompt(
  doc: StudioDoc,
  talk: StudioVisionTalk,
  vision: string | null,
  clues: Map<string, StudioCodeClue>,
): string {
  const seen = clues.size > 0;
  return [
    "Continue this conversation about what a product should become. It ends in a vision file whose goals say who can do what, and by which rules, clearly enough that someone reading the code could tell whether each one is met.",
    "",
    "Cover these before you finish, in whatever order suits the conversation:",
    "- users: every kind of person who uses it.",
    "- journeys: what each of them must be able to do, from start to finish, including what comes after the obvious step (what is lent comes back; what is requested is answered).",
    "- rules: limits, approvals, deadlines, who may do what.",
    "- messages: who is told what, and when.",
    "- scope: what it must not do.",
    "- quality: what good looks like for the whole product.",
    "",
    "Write:",
    '- "reply": one short plain sentence on what their last message adds, without going over earlier ones again. Only when it contradicts something they said, say what.',
    '- "question": the one question that matters most next, about something they said or left out. Ask one thing, in everyday words, not about screens or technology. Never ask again what they skipped or passed over; move on to another topic. Leave it empty once everything is covered and nothing in the code is left to ask about.',
    '- "ideas": up to four things they may have forgotten, each a specific goal in one sentence ("Students can return a book they borrowed"). Never repeat something already said or suggested, or come back to a subject they said no or not now to. Fewer is better; leave it empty when nothing is worth raising.',
    ...(seen
      ? [
          '- "about": on an idea, or beside the question, the id of the spot in the code it comes from, like "C2"; null when it comes from the conversation.',
        ]
      : []),
    '- "covered": every topic above that the whole conversation, with the suggestions they said yes to, has given something usable on, by the words before the colon. One they skipped counts too.',
    "",
    `Answer as {"reply": "...", "question": "...", "about": null, "ideas": [{"text": "...", "about": ${seen ? '"C2"' : "null"}}], "covered": ["users"]}.`,
    "",
    ...(seen
      ? [
          "## Spots in the product's code that look unfinished",
          "Each may show something the product was meant to do and doesn't yet. The person may not know, so bring up those that matter to the people who use it, the ones nearest the conversation first, one or two in each reply, until none is left worth raising. When you can tell what was meant, suggest it as an idea; when you can't, ask, saying what is there today (\"Your admin home page only shows its title. What should librarians see there?\"). Use everyday words: never a file name, an address or a piece of code. Say nothing of those the conversation already settles.",
          ...[...clues].map(([id, c]) => `[${id}] ${c.says} (${c.at})`),
          "",
        ]
      : []),
    ...(doc.start ? [PROJECT[doc.start] ?? "", ""] : []),
    ...(vision ? ["## The vision file as it stands", vision, ""] : []),
    "## The conversation so far",
    talkText(talk),
  ].join("\n");
}

const same = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * The brainstorm that comes before a vision: the person says what they want in their own words,
 * and the agent asks one question at a time and suggests what may be missing. A suggestion only
 * counts once the person says yes. `StudioVision.draftFromTalk` turns it into the vision file.
 */
export class StudioVisionTalkWork {
  constructor(private readonly studio: StudioService) {}

  private change(projectId: string, f: (t: StudioVisionTalk) => StudioVisionTalk): void {
    this.studio.update(projectId, (doc) =>
      doc.vision.talk ? { ...doc, vision: { ...doc.vision, talk: f(doc.vision.talk) } } : doc,
    );
  }

  /** Say something; the agent's reply fills in. Saying the same again after a failure retries. */
  say(projectId: string, said: string): StudioView {
    const talk = this.studio.doc(projectId).vision.talk ?? { turns: [], covered: [] };
    if (talkBusy(talk)) {
      throw conflict("The agent is still answering", "studio_vision_talk_busy");
    }
    const last = talk.turns.at(-1);
    const kept =
      last?.status === "failed" && last.said === said ? talk.turns.slice(0, -1) : talk.turns;
    if (kept.length >= STUDIO_VISION_TURNS_MAX) {
      throw badRequest(
        "This brainstorm is full. Draft the vision from it, or start over.",
        "studio_vision_talk_full",
      );
    }
    const turn: StudioVisionTurn = {
      id: randomUUID(),
      said,
      status: "thinking",
      reply: "",
      question: "",
      clue: null,
      ideas: [],
      error: null,
      at: this.studio.now().toISOString(),
    };
    const next = { ...talk, turns: [...kept, turn] };
    this.studio.update(projectId, (doc) => ({ ...doc, vision: { ...doc.vision, talk: next } }));
    this.studio.runInBackground(projectId, talkJob(turn.id), () =>
      this.reply(projectId, turn.id, next),
    );
    return this.studio.view(projectId);
  }

  /** The code only helps the conversation along, so trouble reading it never stops it. */
  private async clues(root: string, doc: StudioDoc): Promise<StudioCodeClue[]> {
    try {
      return await codeClues(root, doc);
    } catch (error) {
      this.studio.deps.log?.(`studio: reading clues from the code: ${String(error)}`);
      return [];
    }
  }

  private async reply(projectId: string, turnId: string, talk: StudioVisionTalk): Promise<void> {
    let done: Partial<StudioVisionTurn>;
    let covered: StudioVisionTopic[] = [];
    try {
      const project = this.studio.deps.project(projectId);
      const doc = this.studio.doc(projectId);
      const vision = visionForScan(project)?.text ?? null;
      const clues = cluesLeft(talk, await this.clues(project.path, doc));
      const clue = (id: string | null | undefined) => clues.get(id ?? "") ?? null;
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.vision-talk",
        SYSTEM,
        prompt(doc, talk, vision, clues),
        Reply,
      );
      if (asked.ok) {
        const seen = new Set(talk.turns.flatMap((t) => t.ideas.map((i) => same(i.text))));
        const fresh = asked.data.ideas.filter((i) => {
          const key = same(i.text);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        covered = asked.data.covered;
        done = {
          status: "done",
          reply: asked.data.reply,
          question: asked.data.question,
          clue: asked.data.question ? clue(asked.data.about) : null,
          ideas: fresh.map((i) => ({
            id: randomUUID(),
            text: i.text,
            clue: clue(i.about),
            answer: "open",
          })),
        };
      } else done = { status: "failed", error: asked.error };
    } catch (error) {
      done = { status: "failed", error: plainError(error) };
    }
    // Nothing to fill in when the person started over meanwhile.
    this.change(projectId, (t) =>
      t.turns.some((x) => x.id === turnId)
        ? {
            // What was settled stays settled, so the progress never goes back.
            covered: [...new Set([...t.covered, ...covered])],
            turns: t.turns.map((x) => (x.id === turnId ? { ...x, ...done } : x)),
          }
        : t,
    );
  }

  /** Answer one suggestion; it can be changed until the vision is drafted. */
  answer(projectId: string, ideaId: string, answer: StudioVisionIdeaAnswer): StudioView {
    const talk = this.studio.doc(projectId).vision.talk;
    if (!talk?.turns.some((t) => t.ideas.some((i) => i.id === ideaId))) {
      throw notFound("That suggestion is gone", "studio_vision_idea");
    }
    this.change(projectId, (t) => ({
      ...t,
      turns: t.turns.map((x) => ({
        ...x,
        ideas: x.ideas.map((i) => (i.id === ideaId ? { ...i, answer } : i)),
      })),
    }));
    return this.studio.view(projectId);
  }

  /** Start over: the conversation goes, the vision file and any draft stay. */
  clear(projectId: string): StudioView {
    this.studio.update(projectId, (doc) => ({ ...doc, vision: { ...doc.vision, talk: null } }));
    return this.studio.view(projectId);
  }
}
