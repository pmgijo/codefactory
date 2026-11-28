import { ContextDocMeta } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_IMPORT, limitsText } from "@/components/context/import-limits";
import { createMockClient } from "@/lib/api/mock";
import { parseMockContext } from "@/lib/api/mock/context-files";
import { newDocContents, splitTerms } from "@/lib/context-draft";
import { ContextAddPage } from "@/routes/context-add";
import { renderWithClient } from "./utils";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

/** Add document as a page (§12.7): the file the form builds, and what a person sees while typing. */

describe("new document file", () => {
  it("splits keywords on commas, without empties or repeats", () => {
    expect(splitTerms(" kyc, due diligence ,, kyc,onboarding ")).toEqual([
      "kyc",
      "due diligence",
      "onboarding",
    ]);
    expect(splitTerms("")).toEqual([]);
  });

  it("writes front matter that reads back as typed, even for awkward words", () => {
    const keywords = ["kyc", "yes", "2024", "a: b", '"quoted"', "# not a comment"];
    const file = newDocContents({
      title: "Rules: what counts",
      keywords,
      body: "First.\n\nSecond.",
    });
    expect(file.startsWith("---\ntitle: ")).toBe(true);
    // The mock reads a flat subset of YAML; the quoted forms below are what a real parser reads.
    expect(file).toContain('title: "Rules: what counts"');
    expect(file).toContain("  - kyc\n");
    expect(file).toContain('  - "yes"\n');
    expect(file).toContain('  - "2024"\n');
    expect(file).toContain('  - "a: b"\n');
    expect(file.endsWith("\nFirst.\n\nSecond.\n")).toBe(true);
  });

  it("leaves the keywords out when there are none, and parses as a document", () => {
    const file = newDocContents({ title: "CDD requirements", keywords: [], body: "" });
    expect(file).toBe("---\ntitle: CDD requirements\n---\n");
    const { meta } = parseMockContext(
      newDocContents({ title: "CDD requirements", keywords: ["kyc"], body: "Text." }),
    );
    expect(ContextDocMeta.parse(meta).keywords).toEqual(["kyc"]);
  });
});

describe("import limits", () => {
  it("reads the defaults as one line", () => {
    expect(limitsText(EMPTY_IMPORT)).toBe("15 pages · 1 link deep · 2 agents at once · $3 budget");
    expect(limitsText({ ...EMPTY_IMPORT, maxDepth: 0 })).toContain("start page only");
    expect(limitsText({ ...EMPTY_IMPORT, maxDepth: 3 })).toContain("3 links deep");
  });
});

describe("add document page", () => {
  const render = () =>
    renderWithClient(<ContextAddPage projectId="p-storefront" />, createMockClient(), {
      withRouter: true,
    });

  it("shows what agents will see while the document is typed, and adds it only on Add", async () => {
    const { client } = render();
    const add = await screen.findByRole("button", { name: "Add document" });
    expect(add).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.change(screen.getByLabelText("Path"), {
      target: { value: "Regulatory/Onboarding/Fraud Checks" },
    });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Fraud checks" } });
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: "fraud, onboarding" } });
    fireEvent.change(screen.getByLabelText("Text"), {
      target: { value: "Screen every new account for fraud before it opens.\n\nMore detail." },
    });
    const summary = await screen.findByTestId("new-doc-summary");
    expect(summary.textContent).toBe("Screen every new account for fraud before it opens.");
    expect(screen.getByTestId("new-doc-preview").textContent).toContain("fraud");
    // Nothing is saved yet.
    expect((await client.context.library("p-storefront")).docs.map((d) => d.slug)).not.toContain(
      "regulatory/onboarding/fraud-checks",
    );

    await waitFor(() => expect(add).toHaveProperty("disabled", false));
    fireEvent.click(add);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const saved = await client.context.doc("p-storefront", "regulatory/onboarding/fraud-checks");
    expect(saved.doc.meta.keywords).toEqual(["fraud", "onboarding"]);
    expect(saved.doc.summary).toBe("Screen every new account for fraud before it opens.");
  });

  it("won't add over a document that is already saved", async () => {
    const client = createMockClient();
    const { docs } = await client.context.library("p-storefront");
    const taken = docs[0]?.slug ?? "";
    renderWithClient(<ContextAddPage projectId="p-storefront" />, client, { withRouter: true });
    fireEvent.change(await screen.findByLabelText("Path"), { target: { value: taken } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Again" } });
    expect(await screen.findByText("A document is already saved here.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add document" })).toHaveProperty("disabled", true);
  });
});
