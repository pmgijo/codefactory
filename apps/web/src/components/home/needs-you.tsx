import { Link } from "@tanstack/react-router";
import { CheckCheck } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { InboxRow } from "@/components/inbox/inbox-row";
import { groupInbox } from "@/lib/inbox";
import { useSnapshot } from "@/lib/queries";

/** How many items Home answers in place before pointing to the Inbox. */
const SHOWN = 3;

/**
 * What is waiting on you, answerable here (§11.1): the first few open inbox items as the same
 * cards the Inbox uses, with the count and a link to the rest. Says so when nothing waits, and
 * never says "all caught up" before the snapshot has loaded.
 */
export function NeedsYou() {
  const { data } = useSnapshot();
  if (!data) return null;
  const items = groupInbox(data.inbox).flatMap((g) => g.items);
  return (
    <section aria-label="Needs you" data-testid="home-needs-you">
      <div className="mb-1.5 flex items-center gap-2">
        <SectionLabel>Needs you</SectionLabel>
        {items.length > 0 && (
          <span className="rounded-full bg-status-waiting px-1.5 text-3xs font-semibold text-black/80 tabular-nums">
            {items.length}
          </span>
        )}
        <Link to="/inbox" className="ml-auto text-2xs text-muted-foreground hover:text-foreground">
          Open inbox →
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
          <CheckCheck className="size-4" /> You're all caught up. Questions, approvals and pull
          requests ready for review show up here.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {items.slice(0, SHOWN).map((item) => (
            <InboxRow key={item.id} item={item} />
          ))}
          {items.length > SHOWN && (
            <li>
              <Link
                to="/inbox"
                className="block px-3 py-1.5 text-center text-2xs text-muted-foreground hover:text-foreground"
                data-testid="home-needs-you-more"
              >
                {items.length - SHOWN} more in the Inbox
              </Link>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
