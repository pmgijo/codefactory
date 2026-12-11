import type { ApprovalAction, AutonomyLevel } from "@codefactory/contracts";

/** The classifier's verdict on one action: safe, or risky with the approval it needs. */
export type RiskAssessment =
  | { risky: false }
  | {
      risky: true;
      action: ApprovalAction;
      reason: string;
      /**
       * Touches CodeFactory's own credential files (§15): asks at every level, Full included, is
       * refused for read-only sessions, and a remembered approval of the whole tool doesn't
       * cover it.
       */
      codefactory?: true;
      /**
       * Asks at every level, Full included, like `codefactory`, but without its read-only refusal:
       * writing an agent's own allow-list (`./agent-permissions`), which would let that agent
       * run what it lists without CodeFactory asking, and reading an agent CLI's login
       * (`./provider-logins`), which would hand over the user's account.
       */
      always?: true;
    };

export const SAFE: RiskAssessment = { risky: false };

export const risky = (action: ApprovalAction, reason: string): RiskAssessment => ({
  risky: true,
  action,
  reason,
});

/** True for a verdict on CodeFactory's own credential files. */
export const touchesCodeFactory = (risk: RiskAssessment): boolean =>
  risk.risky && risk.codefactory === true;

/**
 * True for a verdict Auto and Full ask about: CodeFactory's credentials, an agent's allow-list,
 * or an agent CLI's login. Unattended permits them.
 */
export const asksAtEveryLevel = (risk: RiskAssessment): boolean =>
  risk.risky && (risk.codefactory === true || risk.always === true);

/**
 * True when the permission level allows, without asking, an action the classifier assessed as
 * `risk`: Auto allows what isn't risky, Full also allows risky work inside the worktree, except
 * what every level asks about. Supervised and read-only sessions decide elsewhere, so never here.
 */
export function levelAllows(autonomy: AutonomyLevel, risk: RiskAssessment): boolean {
  if (autonomy === "unattended") return true;
  if (autonomy === "auto") return !risk.risky;
  if (autonomy === "full") {
    return !risk.risky || (risk.action !== "outside_worktree" && !asksAtEveryLevel(risk));
  }
  return false;
}

/**
 * How severe a verdict is: the highest permission level that still asks about it. CodeFactory's own
 * credentials (every level asks, and read-only sessions are refused) come before what else every
 * level asks about, then a write outside the worktree, which Full asks about, then the risks only
 * Auto asks about, then no risk.
 */
function severity(risk: RiskAssessment): number {
  if (!risk.risky) return 0;
  if (risk.codefactory === true) return 4;
  if (risk.always === true) return 3;
  return risk.action === "outside_worktree" ? 2 : 1;
}

/**
 * The verdict for several checks of one action, or for the parts of one command: the most severe
 * (`severity`), and the first of those, whatever their order. So a risk a level allows (a force
 * push at Full) never hides one it asks about (a delete outside the worktree) (#627).
 */
export function mostSevere(risks: readonly RiskAssessment[]): RiskAssessment {
  let worst: RiskAssessment = SAFE;
  for (const risk of risks) {
    if (severity(risk) > severity(worst)) worst = risk;
  }
  return worst;
}
