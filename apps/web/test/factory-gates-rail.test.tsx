import { type FactoryItem, gateTrail, type MergeCheck } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { diffRulesOnly, gatesDetail, gatesStanding } from "@/components/factory/gates-standing";
import { ItemGateRail, itemTrailInput } from "@/components/factory/item-trail";
import { gatesAndReviewHelp, stepHelp } from "@/components/factory/meta";
import { createMockClient } from "@/lib/api/mock";
import { GATES_DEMO_ITEM } from "@/lib/api/mock/factory-gates";
import { useFactoryItem } from "@/lib/factory";
import { renderWithClient } from "./utils";

/**
 * The Gates step of a factory item's rail (§10.1, Gates on the pull request): its state from the
 * item's own checks, what its mark opens, and a person allowing a finding.
 */

const PROJECT = "p-storefront";
const at = "2026-11-15T09:00:00.000Z";
const check = (name: MergeCheck["name"], state: MergeCheck["state"]): MergeCheck => ({
  name,
  state,
  detail: null,
  escalate: false,
  at,
});
const standing = (...checks: MergeCheck[]) => gatesStanding({ checks });

describe("where an item's gates stand", () => {
  it("reads Checking, Passed, Failed or Skipped from its gates and diff-rules checks", () => {
    expect(standing()).toBeNull();
    expect(standing(check("ci", "pass"), check("review", "pending"))).toBeNull();
    expect(standing(check("gates", "pending"), check("diff_rules", "pass"))).toBe("checking");
    expect(standing(check("gates", "pass"), check("diff_rules", "pending"))).toBe("checking");
    expect(standing(check("gates", "pass"), check("diff_rules", "pass"))).toBe("passed");
    // A failure shows even while the other check is still running.
    expect(standing(check("gates", "fail"), check("diff_rules", "pending"))).toBe("failed");
    expect(standing(check("gates", "pass"), check("diff_rules", "fail"))).toBe("failed");
    // No pull request gates, and the diff rules found nothing: the rules still passed.
    expect(standing(check("gates", "skipped"), check("diff_rules", "pass"))).toBe("passed");
    // Neither ran (an exact revert, or a project without gates before its lines are judged).
    expect(standing(check("gates", "skipped"), check("diff_rules", "skipped"))).toBe("skipped");
  });

  it("pairs each finding with its allowance, and keeps to the head the rules read", () => {
    const result = (head: string, command: string) => ({
      command,
      kind: "tests" as const,
      source: "pr" as const,
      head,
      status: "passed" as const,
      exitCode: 0,
      at,
    });
    const finding = { key: "k1", rule: "suppression" as const, path: "a.ts", line: 3, text: "x" };
    const allowance = {
      key: "k1",
      rule: "suppression" as const,
      path: "a.ts",
      text: "x",
      by: "user" as const,
      reason: "Generated file",
      at,
    };
    const d = gatesDetail({
      gates: [result("old", "pnpm test"), result("new", "pnpm test"), result("new", "pnpm lint")],
      diffRules: {
        head: "new",
        findings: [finding, { ...finding, key: "k2" }],
        unchecked: [],
        partial: false,
        at,
      },
      allowances: [allowance, { ...allowance, key: "gone" }],
    });
    expect(d.head).toBe("new");
    expect(d.results.map((r) => r.command)).toEqual(["pnpm test", "pnpm lint"]);
    expect(d.findings.map((f) => [f.finding.key, f.allowance?.reason ?? null])).toEqual([
      ["k1", "Generated file"],
      ["k2", null],
    ]);
  });
});

describe("a project that sets no pull request gates", () => {
  const prRef = { number: 9, url: "https://github.com/acme/app/pull/9", state: "open" as const };
  const gatesStep = (item: FactoryItem) =>
    gateTrail(itemTrailInput(item, null, false)).find((s) => s.step === "gates");

  it('reads Passed on the rail, with "Diff rules only, no gates set" beside it', async () => {
    const { item: base } = await createMockClient().factory.item(PROJECT, GATES_DEMO_ITEM);
    const item = (checks: MergeCheck[]): FactoryItem => ({ ...base, pr: prRef, checks });
    const only = item([check("gates", "skipped"), check("diff_rules", "pass")]);
    expect(diffRulesOnly(only)).toBe(true);
    expect(gatesStep(only)).toMatchObject({
      state: "passed",
      detail: "Diff rules only, no gates set",
    });
    // Gates that ran and passed say nothing more; an exact revert (both skipped) is Skipped.
    const ran = item([check("gates", "pass"), check("diff_rules", "pass")]);
    expect(diffRulesOnly(ran)).toBe(false);
    expect(gatesStep(ran)).toMatchObject({ state: "passed", detail: null });
    const revert = item([check("gates", "skipped"), check("diff_rules", "skipped")]);
    expect(diffRulesOnly(revert)).toBe(false);
    expect(gatesStep(revert)).toMatchObject({ state: "skipped", detail: null });
    // While the diff rules still read, or after a finding, it is not a pass.
    expect(diffRulesOnly(item([check("gates", "skipped"), check("diff_rules", "pending")]))).toBe(
      false,
    );
    expect(diffRulesOnly(item([check("gates", "skipped"), check("diff_rules", "fail")]))).toBe(
      false,
    );
  });

  it("shows that line on the rail itself, without opening the mark", async () => {
    const client = createMockClient();
    const { item: base, rail } = await client.factory.item(PROJECT, GATES_DEMO_ITEM);
    const only: FactoryItem = {
      ...base,
      pr: prRef,
      checks: [check("gates", "skipped"), check("diff_rules", "pass")],
      gates: [],
      diffRules: null,
    };
    renderWithClient(<ItemGateRail item={only} rail={rail} projectId={PROJECT} />, client, {
      withRouter: true,
    });
    const step = (await screen.findByTestId("gate-rail")).querySelector('[data-step="gates"]');
    expect(step?.getAttribute("data-state")).toBe("passed");
    expect(within(step as HTMLElement).getByTestId("gate-rail-detail").textContent).toBe(
      "Diff rules only, no gates set",
    );
    expect(screen.queryByTestId("gates-detail")).toBeNull();
  });
});

describe("the pipeline diagram's review node", () => {
  it('hints "Gates and review": the gates come first, and it has no node of its own', () => {
    for (const type of ["bug", "feature", "docs"] as const) {
      const hint = gatesAndReviewHelp(type, true);
      expect(hint.startsWith("Gates and review. First: ")).toBe(true);
      expect(hint).toContain(stepHelp("gates", type, true));
      expect(hint).toContain(`Then: ${stepHelp("review", type, true)}`);
    }
  });
});

/** As the item page does: the rail reads the item's own request, and follows its refresh. */
function DemoRail() {
  const { data } = useFactoryItem(PROJECT, GATES_DEMO_ITEM);
  if (!data) return null;
  return <ItemGateRail item={data.item} rail={data.rail} projectId={PROJECT} />;
}

describe("the Gates step on an item's rail", () => {
  /** The mock client's demo item: a failed tests gate and one finding. */
  async function demo() {
    const client = createMockClient();
    const data = await client.factory.item(PROJECT, GATES_DEMO_ITEM);
    return { client, data };
  }
  const rail = (item: FactoryItem, railData: Parameters<typeof itemTrailInput>[1]) =>
    gateTrail(itemTrailInput(item, railData, false)).map((s) => `${s.step}:${s.state}`);

  it("puts work whose gates failed at Gates, with the review locked", async () => {
    const { data } = await demo();
    expect(data.item.stage).toBe("verifying");
    expect(rail(data.item, data.rail)).toEqual([
      "intake:passed",
      "reproduce:passed",
      "implement:passed",
      "gates:failed",
      "review:locked",
      "merge:locked",
    ]);
    // Before it has a pull request, nothing is known about its gates.
    expect(rail({ ...data.item, pr: null, stage: "building" }, null)).toContain("gates:locked");
  });

  it("opens what was checked from the mark, and records a person's allowance", async () => {
    const { client } = await demo();
    renderWithClient(<DemoRail />, client, { withRouter: true });
    // Only the Gates mark opens anything.
    const open = await screen.findAllByTestId("gate-rail-gate-open");
    expect(open).toHaveLength(1);
    expect(open[0]?.getAttribute("aria-label")).toBe("Gates: Failed. Show what was checked");
    fireEvent.click(open[0] as HTMLElement);

    const detail = await screen.findByTestId("gates-detail");
    const gates = within(detail).getAllByTestId("gate-result");
    expect(gates.map((g) => g.dataset.status)).toEqual(["failed", "passed"]);
    // The command, how it ended, and the end of its output.
    expect(gates[0]?.textContent).toContain("pnpm test");
    expect(gates[0]?.textContent).toContain("failed (exit 1)");
    expect(gates[0]?.textContent).toContain("expected 18.99 to be 19");
    expect(gates[1]?.textContent).toContain("passed");
    const finding = within(detail).getByTestId("gate-finding");
    expect(finding.dataset.allowed).toBe("false");
    expect(finding.textContent).toContain("Suppression added");
    expect(finding.textContent).toContain("src/checkout/coupon.ts:42");

    // Allowing needs a reason.
    fireEvent.click(within(finding).getByRole("button", { name: "Allow" }));
    const submit = within(finding).getByRole("button", {
      name: "Allow this finding",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(finding).getByRole("textbox"), { target: { value: "   " } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(finding).getByRole("textbox"), {
      target: { value: "A named constant would hide the tax rule here" },
    });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    // Recorded as the person's, for that finding.
    await waitFor(async () => {
      const after = await client.factory.item(PROJECT, GATES_DEMO_ITEM);
      expect(after.item.allowances).toMatchObject([
        { by: "user", reason: "A named constant would hide the tax rule here" },
      ]);
    });
    // The rail refreshes by itself and shows the allowance in place of the Allow button.
    const allowed = await screen.findByTestId("gate-allowance");
    expect(allowed.textContent).toContain("Allowed by you");
    expect(allowed.textContent).toContain("A named constant would hide the tax rule here");
    expect(screen.getByTestId("gate-finding").dataset.allowed).toBe("true");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });
});
