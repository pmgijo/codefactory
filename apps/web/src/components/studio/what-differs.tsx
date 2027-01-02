import type { StudioChange, StudioView } from "@codefactory/contracts";
import { ValueTraces } from "./legacy-parity";

/** "In the new app it is sent as X" under a "New app" label says so twice. */
const short = (says: string) => {
  const rest = says.replace(/^In the new (?:app|version),?\s+/i, "");
  return rest.charAt(0).toUpperCase() + rest.slice(1);
};

/**
 * Every difference one piece of work settles, each with the old app beside the new app. Falls
 * back to the work's own words when the comparison has been run again since.
 */
export function WhatDiffers({ view, change }: { view: StudioView; change: StudioChange }) {
  const ids = new Set(change.settles);
  // One fix covers a whole call to another system; other work names each point it settles.
  const call = change.parity?.contractId;
  const items = view.doc.parity
    .filter((p) => !call || p.capabilityId === change.capabilityId)
    .flatMap((p) => p.items)
    .filter((i) =>
      call
        ? i.contractId === call && (i.result === "different" || i.result === "missing")
        : ids.has(i.id),
    );
  if (items.length === 0 || (!call && items.length < ids.size))
    return <p className="whitespace-pre-line">{change.story?.summary}</p>;
  return (
    <ul className="divide-y divide-border/60 rounded-md border">
      {items.map((i) => (
        <li key={i.id} className="space-y-1.5 px-3 py-2">
          <p className="font-medium">{i.subject}</p>
          {i.values.length > 0 ? (
            <ValueTraces item={i} />
          ) : (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
              <dt className="text-muted-foreground">Old app</dt>
              <dd>{i.legacySays || "Does it, as the code shows."}</dd>
              <dt className="text-muted-foreground">New app</dt>
              <dd>
                {i.currentSays ? short(i.currentSays) : "Doesn't do it."}
                {i.searched === "not-found" && " Not found anywhere in the new app."}
                {i.searched === "found" && " Found outside this capability's files."}
              </dd>
            </dl>
          )}
        </li>
      ))}
    </ul>
  );
}
