import type { InboxItem, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { CircleHelp, Plus } from "lucide-react";
import { InboxRow } from "@/components/inbox/inbox-row";
import { plainTitle, sided } from "@/components/studio/review-model";
import { buildTiers } from "@/components/studio/review-tiers";
import { rowLink, Section } from "./section";

/** How many of each kind show here before the page that has them all. */
const SHOWN = 3;

/** The decisions to show first: questions, then the most valuable gaps, as Decisions lists them. */
export function firstDecisions(view: StudioView) {
  const waiting = view.doc.changes.filter((c) => c.status === "pending");
  return buildTiers(view, waiting)
    .flatMap((t) => t.order)
    .flatMap((i) => (i.type === "change" ? [i.change] : []))
    .slice(0, SHOWN);
}

/** What waits on the person in this project: inbox items answered in place, then decisions. */
export function ProjectNeedsYou({
  projectId,
  items,
  view,
  decisions,
}: {
  projectId: string;
  items: InboxItem[];
  view: StudioView | undefined;
  decisions: number;
}) {
  const top = view ? firstDecisions(view) : [];
  const params = { projectId };
  return (
    <Section
      label="Needs you"
      count={items.length + decisions}
      testId="overview-needs-you"
      more={
        decisions > 0 && (
          <Link to="/projects/$projectId/studio" params={params} search={{ page: "review" }}>
            All {decisions} decisions →
          </Link>
        )
      }
    >
      {items.slice(0, SHOWN).map((item) => (
        <InboxRow key={item.id} item={item} />
      ))}
      {items.length > SHOWN && (
        <li>
          <Link to="/inbox" className={`${rowLink} justify-center text-muted-foreground`}>
            {items.length - SHOWN} more in the Inbox
          </Link>
        </li>
      )}
      {top.map((c) => (
        <li key={c.id}>
          <Link
            to="/projects/$projectId/studio"
            params={params}
            search={{ page: "review", change: c.id }}
            className={rowLink}
            data-testid="overview-decision"
          >
            {sided(c) ? (
              <CircleHelp className="size-3.5 shrink-0 text-violet-400" aria-label="Question" />
            ) : (
              <Plus className="size-3.5 shrink-0 text-status-done" aria-label="Gap" />
            )}
            <span className="truncate">{view && plainTitle(view.doc, c)}</span>
          </Link>
        </li>
      ))}
    </Section>
  );
}
