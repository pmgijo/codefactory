import { join } from "node:path";
import type { StudioCodeItem, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { upTo } from "./lenient";
import { codeLine, readText } from "./material";
import type { StudioService } from "./studio-service";

/**
 * A second look at what a first reading called unfinished: each claim again beside the lines it
 * points at, so a misread tag, an old comment or a guess about files it hadn't seen doesn't end
 * up on the map. A claim that can't be looked at again is kept as it was.
 */

const BATCH = 12;
const AROUND = 45;

const Answer = z.object({
  items: upTo(z.object({ n: z.coerce.number(), holds: z.boolean() }), BATCH * 2).default([]),
});

/** The lines a claim points at, with some around them; "" when the place doesn't exist. */
export function snippetOf(root: string, at: string): string {
  const out: string[] = [];
  for (const ref of at.split(",").slice(0, 3)) {
    const m = /^(.*?):(\d+)(?:-(\d+))?$/.exec(ref.trim());
    if (!m?.[1] || m[1].startsWith("/") || m[1].split("/").includes("..")) continue;
    let lines: string[];
    try {
      const text = readText(join(root, m[1]), 400_000);
      // Gone, unreadable or binary: nothing to show.
      if (!text) continue;
      lines = text.split("\n");
    } catch {
      continue;
    }
    const from = Math.max(0, Number(m[2]) - AROUND);
    const to = Math.min(lines.length, Number(m[3] ?? m[2]) + AROUND);
    if (from >= lines.length) continue;
    out.push(
      `${m[1]}\n${lines
        .slice(from, to)
        .map((l, i) => `${from + i + 1}|${codeLine(l)}`)
        .join("\n")}`,
    );
  }
  return out.join("\n");
}

export async function confirmUnfinished(
  studio: StudioService,
  projectId: string,
  root: string,
  claims: StudioCodeItem[],
  onUsage: (u: StudioUsage) => void,
): Promise<StudioCodeItem[]> {
  const groups: StudioCodeItem[][] = [];
  for (let i = 0; i < claims.length; i += BATCH) groups.push(claims.slice(i, i + BATCH));
  const kept: StudioCodeItem[][] = groups.map((g) => g);
  await eachLimited(groups, 3, async (group, g) => {
    const asked = await askJson(
      studio,
      projectId,
      "studio.codebase.confirm",
      "You check statements about code against the code itself. Answer with one JSON object and nothing else.",
      [
        "Someone read this code and said the things below don't work for the people using it. For each, look at the code beside it and say whether it holds.",
        "",
        '- "holds": true only when the code shown proves it. False when the code does work, when the claim rests on a comment or on sample data, when it says something exists nowhere and the code shown can\'t prove that, or when nobody using the product would notice.',
        "",
        'Answer as {"items": [{"n", "holds"}]}, one per claim.',
        "",
        ...group.map(
          (c, i) => `## ${i + 1}. ${c.name}\n${snippetOf(root, c.at) || "No code found."}`,
        ),
      ].join("\n"),
      Answer,
      { onUsage, reuse: true },
    );
    if (!asked.ok) return;
    const no = new Set(asked.data.items.filter((i) => !i.holds).map((i) => i.n));
    kept[g] = group.filter((_, i) => !no.has(i + 1));
  });
  return kept.flat();
}
