import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ContextStrip } from "@/components/composer/context-strip";
import { createMockClient } from "@/lib/api/mock";
import { addDocument, removeDocument, restoreDocument, startChoice } from "@/lib/context-choice";
import { buildStartRequest, type ResolvedDraft } from "@/lib/new-session";
import { newSessionDraftKey, useComposerStore } from "@/stores/composer";
import { getNewSessionDraft, useNewSessionStore } from "@/stores/new-session";
import { renderWithClient } from "./utils";

/** The documents a new session's first message will carry (§12.7), as the strip edits them. */

const PROJECT = "p-storefront";
const resolved = {
  provider: undefined,
  model: null,
  effort: null,
  autonomy: "auto",
  planMode: false,
  untilChecksPass: false,
  checkRounds: 3,
  workspace: "worktree",
} as ResolvedDraft;

beforeEach(() => {
  useNewSessionStore.setState({ drafts: {}, firstMessages: {} });
  useComposerStore.getState().clear(newSessionDraftKey(PROJECT));
});

describe("editing the documents a new session gets", () => {
  it("keeps the two lists consistent, so an edit undone leaves no trace", () => {
    const seen = { slug: "a/one", reason: "match" as const };
    const left = removeDocument(undefined, seen);
    expect(left).toEqual({ include: [], exclude: ["a/one"] });
    expect(restoreDocument(left, "a/one")).toEqual({ include: [], exclude: [] });
    expect(startChoice(restoreDocument(left, "a/one"))).toBeUndefined();
    // Leaving out something a person added is just not adding it.
    const added = addDocument(undefined, "b/two");
    expect(added).toEqual({ include: ["b/two"], exclude: [] });
    expect(removeDocument(added, { slug: "b/two", reason: "added" })).toEqual({
      include: [],
      exclude: [],
    });
    // Adding what was left out brings it back instead of listing it twice.
    expect(addDocument(left, "a/one")).toEqual({ include: ["a/one"], exclude: [] });
    expect(addDocument(added, "b/two").include).toEqual(["b/two"]);
  });

  it("sends a choice with the start only when it changes something", () => {
    const input = { text: "Add KYC checks" };
    expect(buildStartRequest(PROJECT, input, resolved, "")).not.toHaveProperty("context");
    expect(
      buildStartRequest(PROJECT, input, resolved, "", { include: [], exclude: [] }),
    ).not.toHaveProperty("context");
    expect(buildStartRequest(PROJECT, input, resolved, "", { exclude: ["a/one"] })).toMatchObject({
      context: { exclude: ["a/one"] },
    });
  });
});

describe("the context strip under the composer", () => {
  const render = () => renderWithClient(<ContextStrip projectId={PROJECT} />, createMockClient());

  it("shows what the text brings in, and why, as it is typed", async () => {
    render();
    useComposerStore
      .getState()
      .setText(newSessionDraftKey(PROJECT), "Add KYC checks to onboarding");
    // Wait for the preview that has the text in it, not the one for the empty draft.
    await waitFor(
      () => expect(screen.getAllByTestId("context-strip-doc").length).toBeGreaterThan(1),
      { timeout: 3_000 },
    );
    const text = screen
      .getAllByTestId("context-strip-doc")
      .map((d) => d.textContent)
      .join(" | ");
    // One document is sent in every brief; the other matches the text on its keywords.
    expect(text).toContain("PII handlingalways");
    expect(text).toMatch(/CDD requirementsmatches (kyc|onboarding)/i);
  });

  it("leaves a document out, shows it struck through, and puts it back", async () => {
    render();
    useComposerStore
      .getState()
      .setText(newSessionDraftKey(PROJECT), "Add KYC checks to onboarding");
    const [first] = await screen.findAllByTestId("context-strip-doc");
    const title = first?.querySelector("span")?.textContent ?? "";
    fireEvent.click(screen.getByRole("button", { name: `Leave out ${title}` }));
    const out = await screen.findByTestId("context-strip-left-out");
    expect(out.textContent).toBe(title);
    expect(
      getNewSessionDraft(useNewSessionStore.getState(), PROJECT).context?.exclude,
    ).toHaveLength(1);
    fireEvent.click(out);
    await waitFor(() => expect(screen.queryByTestId("context-strip-left-out")).toBeNull());
    expect(
      startChoice(getNewSessionDraft(useNewSessionStore.getState(), PROJECT).context),
    ).toBeUndefined();
  });
});
