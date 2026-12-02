import type { GateTrailStep, Session } from "@codefactory/contracts";
import { useNow } from "@/components/factory-view/hooks";
import { carriesWork } from "@/lib/session-rail";
import { GateRail } from "./gate-rail";
import { SessionHeadline } from "./rail-headline";
import { SessionClarifyDetail } from "./session-clarify-detail";
import { SessionGatesDetail } from "./session-gates-detail";
import { SessionStepCard, sessionStepSummary } from "./step-cards";
import { GateStepRow } from "./step-row";
import { sessionStepLabel, useSessionRail } from "./use-session-rail";

/**
 * The gate rail of a session's own work (§16.4), the same picture as a factory item's: Clarify
 * (for a session from an issue), Implement, Gates, Review and Merge, with the gates marked Off when
 * the session's Checks are off. Read from the session, its pull request's gates and details, the
 * review that holds it and its Clarify record (`useSessionRail`); the Gates and Clarify nodes open
 * what was checked. In the GitHub panel's column it is the full stepper (gated flows §16.5): the
 * headline and its action above, a card under each step, the finished steps folded; or, as `steps`,
 * the headline over one compact row whose steps show what they hold on hover. Nothing for a
 * session that carries no work (the Assistant, Chief, a Read-only session).
 */
export function SessionGateRail({
  session,
  layout,
  className,
}: {
  session: Session;
  layout?: "row" | "column" | "steps";
  className?: string;
}) {
  const rail = useSessionRail(session);
  const now = useNow();
  if (!carriesWork(session)) return null;
  const gateDetail = (step: GateTrailStep) => {
    if (step.step === "gates") {
      return <SessionGatesDetail session={session} gates={rail.gates} />;
    }
    if (step.step === "clarify" && rail.clarify) {
      return <SessionClarifyDetail session={session} clarify={rail.clarify} />;
    }
    return null;
  };
  const card = (step: GateTrailStep) => (
    <SessionStepCard step={step} session={session} rail={rail} now={now} />
  );
  if (layout === "steps") {
    return (
      <div className={className ?? "space-y-3"}>
        <SessionHeadline session={session} rail={rail} />
        <GateStepRow
          trail={rail.trail}
          label={sessionStepLabel}
          workers={rail.workers}
          gateDetail={gateDetail}
          card={card}
        />
      </div>
    );
  }
  const column = layout === "column";
  const gates = (
    <GateRail
      trail={rail.trail}
      label={sessionStepLabel}
      workers={rail.workers}
      layout={layout}
      className={column ? undefined : className}
      gateDetail={gateDetail}
      {...(column
        ? {
            card,
            fold: (step: GateTrailStep) => sessionStepSummary(step, session, rail),
          }
        : {})}
    />
  );
  if (!column) return gates;
  return (
    <div className={className ?? "space-y-3"}>
      <SessionHeadline session={session} rail={rail} />
      {gates}
    </div>
  );
}
