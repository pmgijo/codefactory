import { describe, expect, it } from "vitest";
import { AddStudioSourceRequest, StudioCurrentApp } from "../src";

describe("the current app's checklist", () => {
  it("round-trips, with an item not compared yet", () => {
    const app = StudioCurrentApp.parse({
      sourceId: "s1",
      url: "https://www.example.org/",
      status: "read",
      items: [{ id: "a", name: "Search the directory" }],
    });
    expect(app.items[0]).toMatchObject({ state: null, dropped: false, at: [] });
    expect(StudioCurrentApp.parse(JSON.parse(JSON.stringify(app)))).toEqual(app);
  });

  it("is made by the server, never added as a source of its own kind", () => {
    expect(
      AddStudioSourceRequest.safeParse({ kind: "site", title: "x", path: "y", text: "" }).success,
    ).toBe(false);
  });
});
