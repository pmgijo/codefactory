import type { StudioChange, StudioDoc } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { someText, upTo } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * Work made from a gap's own sentence ("The MCP server view shows only a read-only list") reads
 * as a finding, not as work. One batched call words each as a short action a person understands
 * ("Let users add and edit MCP servers"); the gap stays as its Missing line. The title is kept on
 * the change, marked as worded, so it is asked once. Started when the view is read and such work
 * is waiting, whether a run just made it or an earlier run left it.
 */

/** The label a gap's work carries once it has an action title. */
export const WORDED = "Worded from the gap";
const BATCH = 60;

/** Tries at the same work before it is left with its own sentence. */
const TRIES = 3;

const Answer = z.object({
  items: upTo(z.object({ id: z.coerce.string().trim(), title: someText(120) }), BATCH).default([]),
});

const untitled = (c: StudioChange) =>
  c.status === "pending" &&
  c.op === "add-epic" &&
  !!c.epic?.id.startsWith("gap-") &&
  c.epic.source.label !== WORDED;

export class StudioGapTitles {
  /** How often the same work was asked about this session, so a failure isn't retried forever. */
  private readonly tried = new Map<string, number>();

  constructor(private readonly studio: StudioService) {}

  /** Start wording waiting gap work, once, when there is some. */
  maybeStart(projectId: string, doc: StudioDoc): void {
    const todo = doc.changes.filter(untitled).slice(0, BATCH);
    if (todo.length === 0) return;
    const key = `${projectId}:${todo.map((c) => c.id).join(",")}`;
    const tries = this.tried.get(key) ?? 0;
    if (tries >= TRIES || this.studio.isRunning(projectId, "gap-titles")) return;
    this.tried.set(key, tries + 1);
    const caps = new Map(doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name])));
    const prompt = [
      "Each line below is a gap a code check found in a product: what a capability does today and what it is missing.",
      "Word each as the work that closes it: a short action title a product owner understands, under 70 characters, starting with a verb, with no file names and no jargon.",
      'For example, "The MCP server view shows only a read-only list with no add or edit path" becomes "Let users add and edit MCP servers".',
      "",
      'Answer as one JSON object, {"items": [{"id", "title"}]}, with an item for every gap and its number as the id.',
      "",
      ...todo.map(
        // Numbered: given their own long ids, the agent shortens them and no title finds its work.
        (c, i) =>
          `[${i + 1}] ${caps.get(c.capabilityId ?? "") ?? c.capability?.name ?? ""}: ${c.epic?.summary ?? c.after ?? ""}`,
      ),
    ].join("\n");
    this.studio.runInBackground(projectId, "gap-titles", async () => {
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.gap-titles",
        "You word product work plainly. Answer with one JSON object and nothing else.",
        prompt,
        Answer,
      );
      if (!asked.ok) return;
      const titles = new Map(
        asked.data.items.flatMap((i) => {
          const work = todo[Number(i.id) - 1];
          return work ? [[work.id, i.title.replace(/[.\s]+$/, "").slice(0, 120)] as const] : [];
        }),
      );
      this.studio.update(projectId, (d) => ({
        ...d,
        changes: d.changes.map((c) => {
          const t = titles.get(c.id);
          if (!t || !untitled(c) || !c.epic) return c;
          const cap = caps.get(c.capabilityId ?? "") ?? c.capability?.name ?? "";
          return {
            ...c,
            title: `Add epic ${t} to ${cap}`,
            after: t,
            epic: {
              ...c.epic,
              title: t,
              source: { ...c.epic.source, label: WORDED },
              stories: c.epic.stories.map((s, i) => (i === 0 ? { ...s, title: t } : s)),
            },
          };
        }),
      }));
    });
  }
}
