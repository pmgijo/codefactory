import {
  type FactoryAllowFindingRequest,
  type FactoryItem,
  type GateAllowance,
  unallowedFindings,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import type { FactoryContext } from "./context";

/**
 * A person's allowance of a diff-rule finding (§10.1, Gates on the pull request). Only a person
 * records one, through the UI's route: no agent tool, MCP tool or other agent route calls this.
 * It covers that exact finding (its key: rule, file and line text); a new or changed finding on
 * a later head has another key and needs its own. Work that then merges automatically is always
 * set aside for a spot-check (`spot-checks.ts`).
 */

/** The allowances that cover a finding of the head the diff rules last read. */
export function allowancesInUse(
  item: Partial<Pick<FactoryItem, "allowances" | "diffRules">>,
): GateAllowance[] {
  const keys = new Set((item.diffRules?.findings ?? []).map((f) => f.key));
  return (item.allowances ?? []).filter((a) => keys.has(a.key));
}

/**
 * Allow one finding of the item's pull request, with the person's reason. An item that failed
 * with the diff rules among its failed checks goes back to verification once no finding is left
 * without an allowance; every other check still applies there.
 */
export function allowFinding(
  ctx: FactoryContext,
  projectId: string,
  itemId: string,
  req: FactoryAllowFindingRequest,
): FactoryItem {
  const item = ctx.store.item(itemId);
  if (!item || item.projectId !== projectId) {
    throw notFound(`No factory item ${itemId}`, "item_not_found");
  }
  const finding = item.diffRules?.findings.find((f) => f.key === req.key);
  if (!finding) {
    throw conflict(
      "That finding isn't on the pull request's head any more: it was removed or changed, and a changed finding needs its own allowance",
      "finding_not_found",
    );
  }
  if (item.allowances.some((a) => a.key === req.key)) {
    throw conflict("That finding is allowed already", "finding_allowed");
  }
  if (item.pr?.state !== "open" && item.pr?.state !== "draft") {
    throw conflict(`Item ${item.id} has no open pull request`, "no_open_pr");
  }
  const allowance: GateAllowance = {
    key: finding.key,
    rule: finding.rule,
    path: finding.path,
    text: finding.text,
    by: "user",
    reason: req.reason,
    at: ctx.now().toISOString(),
  };
  return ctx.store.updateItem(item.id, (i) => {
    const allowances = [...i.allowances, allowance];
    const open = unallowedFindings(i.diffRules?.findings ?? [], allowances);
    const stoppedOnRules =
      i.stage === "failed" && i.checks.some((c) => c.name === "diff_rules" && c.state === "fail");
    if (!stoppedOnRules || open.length > 0) return { ...i, allowances };
    return {
      ...i,
      allowances,
      stage: "verifying",
      reason: null,
      failureKind: null,
      finishedAt: null,
      note: "Its diff-rule findings were allowed by a person; checking again",
    };
  });
}
