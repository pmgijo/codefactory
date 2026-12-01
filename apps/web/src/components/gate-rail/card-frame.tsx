import type { GateTrailStep, Session } from "@codefactory/contracts";
import type { ReactNode } from "react";
import type { SessionRail } from "./use-session-rail";

/** The frame of a step's card in the GitHub panel's stepper, and what every card is given. */

export interface CardProps {
  step: GateTrailStep;
  session: Session;
  rail: SessionRail;
  now: number;
}

export function CardFrame({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div
      className="mt-1.5 space-y-1.5 rounded-md border border-border/70 bg-card/60 p-2 text-2xs"
      data-testid={testId}
    >
      {children}
    </div>
  );
}
