import { describe, expect, it } from "vitest";
import { confluencePage } from "../src/services/jira/parse";
import { readSource } from "../src/services/requirements/sources";
import { shareId } from "../src/services/teams/sharepoint";

/** Confluence and SharePoint as sources: the request is read by the matching sign-in's reader. */
describe("Confluence and SharePoint sources", () => {
  it("reads a Confluence page through the Atlassian reader, and a SharePoint link through Microsoft's", async () => {
    const readers = {
      confluence: async (url: string) => ({ title: "Credit policy", text: `page ${url}` }),
      sharepoint: async (url: string) => ({ title: "SOP.docx", text: `file ${url}` }),
    };
    const page = await readSource(
      { from: "confluence", url: "https://bank.atlassian.net/wiki/spaces/CR/pages/42/Policy" },
      readers,
    );
    expect(page).toMatchObject({ kind: "document", origin: "confluence", title: "Credit policy" });
    const file = await readSource(
      { from: "sharepoint", url: "https://bank.sharepoint.com/sites/ops/SOP.docx", title: "SOP" },
      readers,
    );
    expect(file).toMatchObject({ origin: "sharepoint", title: "SOP" });
    await expect(
      readSource({ from: "confluence", url: "https://bank.atlassian.net/wiki/x" }, {}),
    ).rejects.toThrow(/Confluence isn't set up/);
  });

  it("finds a Confluence page's title and text in the shapes the MCP server answers", () => {
    expect(confluencePage({ title: "A", body: "# Rules\nLVR under 80%" })).toEqual({
      title: "A",
      text: "# Rules\nLVR under 80%",
    });
    expect(
      confluencePage({
        data: { title: "B", body: { storage: { value: "<p>LVR under <b>80%</b></p>" } } },
      }).text,
    ).toContain("LVR under 80%");
  });

  it("encodes a sharing link the way Graph expects", () => {
    expect(shareId("https://x.sharepoint.com/a?b=c")).toBe(
      `u!${Buffer.from("https://x.sharepoint.com/a?b=c").toString("base64url")}`,
    );
    expect(shareId("https://x.sharepoint.com/a")).not.toMatch(/[=+/]/);
  });
});
