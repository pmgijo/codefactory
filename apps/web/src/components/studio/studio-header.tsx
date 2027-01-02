import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { studioWorking } from "@/lib/studio";
import type { StudioPageKey } from "./studio-nav";
import { nextStep } from "./studio-steps";

interface At {
  projectId: string;
  view: StudioView;
  page: StudioPageKey;
}

/** The next thing to do, from what is really done, or that the studio is working. */
function NextStep({ projectId, view, page }: At) {
  const next = nextStep(view);
  const here = page === "evidence" ? "sources" : page === "scans" ? "synthesize" : page;
  return next && next.page !== here ? (
    <Button asChild size="sm">
      {next.page === "factory" ? (
        <Link to="/projects/$projectId" params={{ projectId }} search={{ tab: "factory" }}>
          Next: {next.label} <ArrowRight />
        </Link>
      ) : (
        <Link to="/projects/$projectId/studio" params={{ projectId }} search={{ page: next.page }}>
          Next: {next.label} <ArrowRight />
        </Link>
      )}
    </Button>
  ) : (
    !next && studioWorking(view) && (
      <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-status-running/12 px-2 py-0.5 text-2xs font-medium text-status-running">
        <Loader2 className="size-3 animate-spin" /> Working. You can leave this page.
      </span>
    )
  );
}

/** The bar over a Product Studio page: where you are, the page's buttons, and what comes next. */
export function StudioHeader({
  title,
  children,
  noNext,
  ...at
}: At & {
  title: string;
  children?: ReactNode;
  /** The page says what to do next itself. */
  noNext?: boolean;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-5 pt-3">
      <h2 className="text-base leading-7 font-semibold tracking-tight">{title}</h2>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {children}
        {!noNext && <NextStep {...at} />}
      </div>
    </div>
  );
}
