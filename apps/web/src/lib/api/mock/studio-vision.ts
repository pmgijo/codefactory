import {
  parseVision,
  type StudioDoc,
  type StudioView,
  type StudioVisionTopic,
} from "@codefactory/contracts";
import type { z } from "zod";
import type { StudioApi } from "../studio-api";

type Change = (
  projectId: string,
  f: (d: StudioDoc) => z.input<typeof StudioDoc>,
) => Promise<StudioView>;

const TOPICS: StudioVisionTopic[] = ["users", "journeys", "rules", "messages", "scope", "quality"];

/** The mock's vision brainstorm and goal check, which answer at once. */
export function mockVisionTalk(
  change: Change,
): Pick<
  StudioApi,
  | "sayInVision"
  | "answerVisionIdea"
  | "draftVisionFromTalk"
  | "clearVisionTalk"
  | "checkVisionGoals"
> {
  const now = () => new Date().toISOString();
  return {
    sayInVision: async (projectId, text) =>
      change(projectId, (d) => {
        const turns = d.vision.talk?.turns ?? [];
        const n = turns.length;
        const turn = {
          id: `turn-${n + 1}`,
          said: text,
          status: "done" as const,
          reply: n === 0 ? "So most of it is about people getting an answer the same day." : "",
          question: n === 0 ? "What happens when a request is turned down?" : "",
          ideas:
            n === 0
              ? [
                  { id: "idea-1", text: "A customer can cancel a request they made" },
                  {
                    id: "idea-2",
                    text: "A customer gets an email when a request is decided",
                    clue: {
                      at: "app/requests/page.tsx:12",
                      says: 'an empty place in the screen is labelled "Notifications"',
                    },
                  },
                ]
              : [],
          at: now(),
        };
        return {
          ...d,
          vision: {
            ...d.vision,
            talk: { turns: [...turns, turn], covered: n === 0 ? ["users"] : TOPICS },
          },
        };
      }),
    answerVisionIdea: async (projectId, ideaId, answer) =>
      change(projectId, (d) => ({
        ...d,
        vision: {
          ...d.vision,
          talk: d.vision.talk && {
            ...d.vision.talk,
            turns: d.vision.talk.turns.map((t) => ({
              ...t,
              ideas: t.ideas.map((i) => (i.id === ideaId ? { ...i, answer } : i)),
            })),
          },
        },
      })),
    draftVisionFromTalk: async (projectId) =>
      change(projectId, (d) => {
        const yes = (d.vision.talk?.turns ?? [])
          .flatMap((t) => t.ideas)
          .filter((i) => i.answer === "yes");
        const contents = ["# Vision", "", "## Goals", ...yes.map((i) => `- ${i.text}`), ""].join(
          "\n",
        );
        return {
          ...d,
          vision: {
            ...d.vision,
            draft: { from: "talk", paragraph: "", contents, status: "ready", updatedAt: now() },
          },
        };
      }),
    clearVisionTalk: async (projectId) =>
      change(projectId, (d) => ({ ...d, vision: { ...d.vision, talk: null } })),
    // The mock calls a goal of fewer than ten words too general.
    checkVisionGoals: async (projectId, contents) =>
      change(projectId, (d) => {
        const checked = parseVision(contents).goals;
        return {
          ...d,
          vision: {
            ...d.vision,
            check: {
              status: "done",
              checked,
              vague: checked
                .filter((g) => g.split(/\s+/).length < 10)
                .map((goal) => ({
                  goal,
                  why: "It doesn't say who can do what.",
                  better: [`${goal}: a customer can see it within [how long]`],
                })),
              // While a draft waits, its first goal stands for one the draft changed.
              changed: d.vision.draft
                ? checked.slice(0, 1).map((goal) => ({
                    goal,
                    said: d.vision.talk?.turns[0]?.said ?? "",
                    why: "You didn't say who can do this; the goal decides it.",
                    better: [`${goal} (who can do this is open)`],
                  }))
                : null,
              at: now(),
            },
          },
        };
      }),
  };
}
