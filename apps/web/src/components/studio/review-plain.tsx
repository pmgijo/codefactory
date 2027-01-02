import type { StudioChange, StudioView } from "@codefactory/contracts";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TagPill } from "./review-list";
import { pathOf, plainTitle } from "./review-model";
import { gapOf, isFact, liftFiles, splitGap, tagOf, whyItMatters } from "./review-words";
import { WhatDiffers } from "./what-differs";

/**
 * A new capability or a piece of work, said plainly in three short blocks: what exists today,
 * what's missing, and why it matters (or the work itself). File names stay out of the prose;
 * they are listed under "How this was decided".
 */

export const PLAIN_OPS: StudioChange["op"][] = [
  "add-capability",
  "add-epic",
  "add-story",
  "add-bug",
];

/** The files a change's words name, for "How this was decided". */
export function filesOf(view: StudioView, change: StudioChange): string[] {
  const gap = gapOf(view.doc, change);
  const p = change.parity;
  const sides = p
    ? [
        p.legacy && `Old app: ${p.legacy.path}${p.legacy.line ? `:${p.legacy.line}` : ""}`,
        p.current && `This app: ${p.current.path}${p.current.line ? `:${p.current.line}` : ""}`,
      ].filter((x): x is string => !!x)
    : [];
  return [
    ...sides,
    ...new Set(
      [gap?.line ?? "", change.capability?.summary ?? "", change.why].flatMap(
        (t) => liftFiles(t).files,
      ),
    ),
  ];
}

/** Work made from the gap itself: its only content is the Missing line already shown. */
const gapOnly = (c: StudioChange, gapLine?: string) =>
  !!c.epic &&
  (!c.epic.summary || c.epic.summary === gapLine) &&
  c.epic.stories.every((s) => s.title === c.epic?.title);

export function Block({
  label,
  aside,
  children,
}: {
  label: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1">
      <h4 className="flex items-center gap-2 text-2xs text-muted-foreground">
        {label}
        {aside}
      </h4>
      <div className="leading-relaxed">{children}</div>
    </section>
  );
}

export function PlainBody({ view, change }: { view: StudioView; change: StudioChange }) {
  const { doc } = view;
  if (change.op === "add-bug" && change.parity) {
    const p = change.parity;
    // Work that settles several differences says them all, and what has to hold after it.
    const several = p.contractId !== "" || change.settles.length > 1;
    return (
      <div className="space-y-4">
        {change.why && change.value !== null && <Block label="Why it matters">{change.why}</Block>}
        {several && change.story ? (
          <>
            <Block label="What differs">
              <WhatDiffers view={view} change={change} />
            </Block>
            <Block label="Has to hold after">
              <ul className="list-disc space-y-0.5 pl-4">
                {change.story.acceptanceCriteria.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </Block>
          </>
        ) : (
          <>
            <Block label="Old app">{p.legacySays || "Does it, as the code shows."}</Block>
            <Block label="New app">
              {p.currentSays || "Doesn't do it."}
              {p.searched === "not-found" && " Not found anywhere in the new app."}
              {p.searched === "found" && " Found outside this capability's files."}
            </Block>
          </>
        )}
        {p.confidence !== "high" && (
          <Block label="How sure the check is">
            {p.confidence === "low"
              ? "Not sure: this app may do it in code the check didn't see."
              : "Fairly sure: one side was inferred."}
          </Block>
        )}
        {p.ruleId && <Block label="Its rule">{p.ruleId}</Block>}
      </div>
    );
  }
  const gap = gapOf(doc, change);
  const split = gap ? splitGap(liftFiles(gap.line).text) : null;
  const summary = liftFiles(change.capability?.summary ?? "").text;
  // The value gate's sentence on what it gives the product, when the change has one.
  const valueLine =
    change.why && !/^Closes the gap/.test(change.why) && change.why !== gap?.line
      ? liftFiles(change.why).text
      : null;
  const why = valueLine ?? whyItMatters(view.vision.goals, gap);
  const tag = tagOf(doc, change);
  const impact = gap && change.op !== "add-capability" ? tag : null;
  const work = doc.changes.filter(
    (c) =>
      c.capabilityId === change.capabilityId &&
      c.id !== change.id &&
      c.status === "pending" &&
      (c.op === "add-epic" || c.op === "add-story"),
  );
  const cap = pathOf(doc, change).capability;
  // One debate settles a capability's work, so its choices show once, on the first of its gaps.
  const leads = doc.changes.find(
    (c) => c.capabilityId === change.capabilityId && ["add-epic", "add-capability"].includes(c.op),
  );
  const answers =
    leads?.id === change.id
      ? ((change.epic?.decision ?? change.capability?.decision)?.answers ?? [])
      : [];
  return (
    <div className="space-y-4">
      {change.op === "add-capability" && !isFact(doc, change) ? (
        <>
          <Block label="Today">Nothing in your code does this yet.</Block>
          {summary && <Block label="What it is">{summary}</Block>}
        </>
      ) : (
        <Block label="Today">{split?.today ?? (summary || `Your code already does ${cap}.`)}</Block>
      )}
      {change.op === "add-capability" && isFact(doc, change) && !gap ? (
        <Block label="Missing">Nothing. Your code does all of it.</Block>
      ) : (
        split && (
          <Block label="Missing" aside={impact && <TagPill tag={impact} />}>
            {split.missing}
          </Block>
        )
      )}
      {change.op === "add-epic" && change.epic && !gapOnly(change, gap?.line) && (
        <Block label="The work">
          {change.epic.summary && <p>{liftFiles(change.epic.summary).text}</p>}
          {change.epic.stories.length > 0 && (
            <ul className={cn("space-y-0.5", change.epic.summary && "pt-1.5")}>
              {change.epic.stories.map((s) => (
                <li key={s.id} className="flex gap-2">
                  <span className="text-muted-foreground">·</span>
                  <span>{s.title}</span>
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}
      {answers.length > 0 && (
        <Block label="Decided for you">
          <ul className="space-y-1.5" data-testid="studio-answers">
            {answers.map((a) => (
              <li key={a.question}>
                <span className="text-muted-foreground">{a.question}</span> {a.answer}
              </li>
            ))}
          </ul>
        </Block>
      )}
      {change.op === "add-story" && change.story && (
        <Block label="The work">
          {change.story.summary && <p>{liftFiles(change.story.summary).text}</p>}
          {change.story.acceptanceCriteria.length > 0 && (
            <ul className="space-y-0.5 pt-1.5">
              {change.story.acceptanceCriteria.map((a) => (
                <li key={a} className="flex gap-2">
                  <span className="text-muted-foreground">·</span>
                  <span>{a}</span>
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}
      {why && change.op !== "add-capability" && <Block label="Why it matters">{why}</Block>}
      {change.op === "add-capability" && work.length > 0 && (
        <Block label="Work to close the gap">
          <ul className="space-y-0.5">
            {work.map((w) => (
              <li key={w.id} className="flex items-center gap-2">
                <span className="text-muted-foreground">·</span>
                <span className="min-w-0 flex-1 truncate">{plainTitle(doc, w)}</span>
              </li>
            ))}
          </ul>
          <p className="pt-1 text-2xs text-muted-foreground">
            Each is its own line in the list. Adding the work also keeps this capability.
          </p>
        </Block>
      )}
    </div>
  );
}

const IMPACT_TAG = {
  high: { label: "High", tone: "failed" },
  medium: { label: "Medium", tone: "waiting" },
  low: { label: "Low", tone: "muted" },
} as const;

/** One item of a bundle, compact: its name and tag, what it does today, and what's missing. */
export function BundleCard({ view, change }: { view: StudioView; change: StudioChange }) {
  const { doc } = view;
  const gap = gapOf(doc, change);
  const split = gap ? splitGap(liftFiles(gap.line).text) : null;
  const summary = liftFiles(change.capability?.summary ?? "").text;
  const tag = tagOf(doc, change);
  const today = split?.today ?? summary;
  return (
    <div className="space-y-1 rounded-md border border-border px-3 py-2.5">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-medium">{plainTitle(doc, change)}</p>
        {tag && <TagPill tag={tag} />}
      </div>
      {today && <p className="leading-relaxed text-muted-foreground">{today}</p>}
      {split && gap && (
        <p className="flex items-start gap-1.5 leading-relaxed">
          <span className="shrink-0 text-muted-foreground">Missing:</span>
          <span className="min-w-0 flex-1">{split.missing}</span>
          <TagPill tag={IMPACT_TAG[gap.impact]} />
        </p>
      )}
    </div>
  );
}
