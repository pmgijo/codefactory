import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { StudioDoc, StudioEpic } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { splitNotes, withNotesInStory } from "../src/services/studio/build-notes";
import {
  callsIn,
  deadEnds,
  missingAddresses,
  placeholdersIn,
  served,
} from "../src/services/studio/dead-ends";
import type { StudioService } from "../src/services/studio/studio-service";
import { knownGaps, unaccounted } from "../src/services/studio/uncovered";

const page = `
await api(\`/news/\${id}\`);
await api<{ data: News[] }>(\`/news\${query ? \`?\${query}\` : ''}\`);
await api('/news?limit=50');
await api(\`/news/\${id}/publish\`, { method: 'PATCH' });
await api(\`/news/\${id}/unpublish\`, { method: 'PATCH' });
await fetch(\`\${MAPS_URL}/geocode\`);
await fetch(\`\${API_URL}/health\`);
router.push('/nowhere');
`;
const endpoints = ["GET /news", "GET /news/:id", "PATCH /news/:id/publish", "GET /health"].map(
  (name, i) => ({ name, at: `api/news.controller.ts:${i + 1}` }),
);

describe("calls to an address the server doesn't have", () => {
  it("reads each call's method and path, without its query, and no page links", () => {
    expect(callsIn("f.tsx", page).map((c) => `${c.method} ${c.route}`)).toEqual([
      "GET /news/{}",
      "GET /news",
      "GET /news",
      "PATCH /news/{}/publish",
      "PATCH /news/{}/unpublish",
      "GET /geocode",
      "GET /health",
    ]);
  });

  it("names only the missing one, not a call to a service it doesn't know", () => {
    expect(missingAddresses(callsIn("f.tsx", page), endpoints)).toEqual([
      {
        file: "f.tsx",
        line: 6,
        says: "calls PATCH /news/{}/unpublish, which the server doesn't have",
      },
    ]);
    // Nothing reaches a server whose addresses weren't read, so nothing can be called missing.
    expect(missingAddresses(callsIn("f.tsx", page), [])).toEqual([]);
  });

  it("knows an address by any prefix, value style or method the code picks", () => {
    const call = { via: "api", method: "GET", route: "/news/{}", file: "f", line: 1 };
    for (const name of ["GET /api/v1/news/{id}", "ANY /news/<int:id>", "GET /news/*"])
      expect(served(call, [{ name }])).toBe(true);
    expect(served({ ...call, method: null }, [{ name: "PUT /news/:id" }])).toBe(true);
    expect(served(call, [{ name: "GET /news" }])).toBe(false);
  });
});

it("finds what a screen says isn't there yet, not what a comment says", () => {
  const source = "// coming soon\n<p>Downloads coming soon.</p>\nsave(); // not yet implemented";
  expect(placeholdersIn("f.tsx", source).map((s) => s.line)).toEqual([2]);
});

describe("confirming a dead end", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("keeps what holds a person up, as work even beside work much like it", async () => {
    root = mkdtempSync(join(tmpdir(), "cf-dead-ends-"));
    mkdirSync(dirname(join(root, "web/news.tsx")), { recursive: true });
    writeFileSync(join(root, "web/news.tsx"), `${page}\n<p>Certificates coming soon</p>`);
    const AT = "2026-12-01T10:00:00.000Z";
    const doc = {
      ...StudioDoc.parse({ projectId: "p", createdAt: AT, updatedAt: AT }),
      appProfiles: [{ endpoints }],
    } as unknown as StudioDoc;
    const studio = {
      deps: {
        project: () => ({ path: root }),
        store: { answer: () => null, keepAnswer: () => {} },
      },
      complete: async () =>
        JSON.stringify({
          items: [
            {
              id: "D1",
              result: "blocked",
              doing: "Take a news article off the site",
              line: "Unpublishing news fails.",
            },
            { id: "D2", result: "harmless", doing: "See certificates", line: "" },
          ],
        }),
    } as unknown as StudioService;
    const found = await deadEnds(studio, "p", doc, () => {});
    expect(found).toMatchObject([{ refused: true, absent: true, at: "web/news.tsx:6" }]);
    expect(await deadEnds(studio, "p", doc, () => {}, ["other"])).toEqual([]);

    const gaps = knownGaps(doc, [], found);
    const near = "Let staff unpublish events and sermons";
    const answer = { work: [], rest: [{ gap: "G1", by: near, why: "" }] };
    const { changes } = unaccounted("r", gaps, answer, [{ title: near, text: near }]);
    expect(changes).toHaveLength(1);
  });
});

describe("an epic's summary", () => {
  const summary =
    "Members can sign in again. Ranked below the refresh epic. Do not start until the owner confirms this rule. Changes to apps/api/src/auth go to a human reviewer.";

  it("says what the owner needs, with the build notes moved to the first story", () => {
    expect(splitNotes(summary).says).toBe(
      "Members can sign in again. Do not start until the owner confirms this rule.",
    );
    const story = { id: "s", title: "Sign in", summary: "Fix the redirect." };
    const source = { kind: "code", ref: null, label: "" };
    const epic = StudioEpic.parse({ id: "e", title: "T", summary, source, stories: [story] });
    const out = withNotesInStory(epic);
    expect(out.summary).not.toContain("epic");
    expect(out.stories[0]?.summary).toBe(
      "Fix the redirect.\n\nRanked below the refresh epic. Changes to apps/api/src/auth go to a human reviewer.",
    );
    expect(withNotesInStory({ ...epic, stories: [] }).summary).toBe(summary);
  });
});
