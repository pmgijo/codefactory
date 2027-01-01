import type { CapabilityTrace, TraceMark, TraceRule } from "@codefactory/contracts";
import { Fragment, type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";
import { CodeRef, MethodBadge, splitEndpoint } from "./current-state-bits";
import { NotApplicable } from "./parity-decisions";

/** The five parts of a capability's trace: features, rules, screens, data, downstream calls. */

const MARK: Record<TraceMark, { label: string; cls: string }> = {
  confirmed: { label: "Confirmed", cls: "text-status-done" },
  guess: { label: "Guess, check it", cls: "text-status-waiting" },
  unchecked: { label: "Not compared", cls: "text-muted-foreground" },
};

const STATUS: Record<TraceRule["status"], { label: string; dot: string }> = {
  matches: { label: "Matches", dot: "bg-status-done" },
  different: { label: "Different", dot: "bg-amber-500" },
  missing: { label: "Missing here", dot: "bg-status-failed" },
  "only-new": { label: "Only in new app", dot: "bg-muted-foreground/50" },
  "no-gap": { label: "No gap found", dot: "border border-status-done bg-status-done/30" },
  unaccounted: { label: "Not accounted for", dot: "bg-sky-500" },
  "not-compared": { label: "Not compared", dot: "border border-dashed border-foreground/50" },
  "expected-change": { label: "Expected to change", dot: "bg-muted-foreground/25" },
};

const FILTERS: (TraceRule["status"] | "all")[] = [
  "all",
  "different",
  "missing",
  "matches",
  "no-gap",
  "unaccounted",
  "not-compared",
  "only-new",
  "expected-change",
];

function Mark({ mark }: { mark: TraceMark }) {
  return (
    <span className={cn("text-2xs whitespace-nowrap", MARK[mark].cls)}>{MARK[mark].label}</span>
  );
}

function Status({ status }: { status: TraceRule["status"] }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-2xs whitespace-nowrap">
      <span className={cn("size-2 shrink-0 rounded-[2px]", STATUS[status].dot)} />
      {STATUS[status].label}
    </span>
  );
}

function Part({
  n,
  title,
  line,
  children,
}: {
  n: number;
  title: string;
  line: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">
          <span className="mr-1.5 text-muted-foreground tabular-nums">{n}</span>
          {title}
        </h3>
        <p className="text-2xs text-muted-foreground">{line}</p>
      </div>
      {children}
    </section>
  );
}

const box = "overflow-clip rounded-lg border border-border bg-card";
const ROW = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-6";
const head = "border-b border-border bg-muted/70 px-4 py-1.5 text-2xs text-muted-foreground";
const empty = "px-4 py-3 text-2xs text-muted-foreground";

export function TraceSections({ projectId, trace }: { projectId: string; trace: CapabilityTrace }) {
  const [onlyGuesses, setOnlyGuesses] = useState(false);
  const keep = (m: TraceMark) => !onlyGuesses || m === "guess";
  return (
    <div className="space-y-6">
      <label className="flex w-fit items-center gap-2 text-2xs text-muted-foreground">
        <input
          type="checkbox"
          checked={onlyGuesses}
          onChange={(e) => setOnlyGuesses(e.target.checked)}
        />
        Show only guesses
      </label>
      <Part
        n={1}
        title="Features"
        line="Each feature of the old app with its rules, and how many of them the compare found done in the capability that does it in the new app."
      >
        <div className={box}>
          <div className={cn(head, ROW)}>
            <span>Old app</span>
            <span>New app</span>
            <span className="sr-only">Decision</span>
          </div>
          {trace.features.filter((f) => keep(f.mark)).length === 0 ? (
            <p className={empty}>No feature of the old app is matched here.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {trace.features
                .filter((f) => keep(f.mark))
                .map((f) => (
                  <li
                    key={f.id}
                    className={cn(
                      ROW,
                      "items-start px-4 py-2 text-xs",
                      f.treatment === "retire" && "text-muted-foreground",
                    )}
                  >
                    <span className="min-w-0">
                      <span
                        className={cn("block truncate", f.treatment === "retire" && "line-through")}
                      >
                        {f.name}
                      </span>
                      <CodeRef at={f.oldAt} />
                    </span>
                    <span className="min-w-0">
                      {f.treatment === "retire" ? (
                        <span className="text-2xs">
                          Not applicable{f.reason ? `: ${f.reason}` : ""}
                        </span>
                      ) : (
                        <FeatureRules feature={f} />
                      )}
                    </span>
                    <NotApplicable
                      projectId={projectId}
                      feature={{
                        id: f.id,
                        name: f.name,
                        treatment: f.treatment,
                        retireReason: f.reason || null,
                      }}
                    />
                  </li>
                ))}
            </ul>
          )}
        </div>
      </Part>
      <Rules rules={trace.rules.filter((r) => keep(r.mark))} />
      <Part
        n={3}
        title="Screens and endpoints"
        line="Where people reach it, and the calls behind it."
      >
        <div className="grid gap-3 md:grid-cols-2">
          <div className={box}>
            <p className={head}>Old app: how a person goes through it</p>
            {trace.steps.length === 0 ? (
              <p className={empty}>The steps weren't found in the old code.</p>
            ) : (
              <ol className="list-decimal space-y-1 py-2 pr-4 pl-8 text-xs">
                {trace.steps.map((s, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: ordered steps
                  <li key={i}>{s}</li>
                ))}
              </ol>
            )}
          </div>
          <div className={box}>
            <p className={head}>New app</p>
            {trace.screens.length === 0 ? (
              <p className={empty}>No screen or endpoint found in this capability's files.</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {trace.screens.map((s) => {
                  const ep = s.kind === "endpoint" ? splitEndpoint(s.name) : null;
                  return (
                    <li key={`${s.kind}${s.name}${s.at}`} className="px-4 py-1.5 text-xs">
                      <span className="flex items-center gap-1.5">
                        {ep ? (
                          <MethodBadge method={ep.method} />
                        ) : (
                          <span className="text-2xs text-muted-foreground">Screen</span>
                        )}
                        <span className="truncate">{ep ? ep.path : s.name}</span>
                      </span>
                      <CodeRef at={s.at} />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </Part>
      <Part
        n={4}
        title="Data"
        line="What the new app keeps for it. How either app stores data isn't compared."
      >
        <div className={box}>
          {trace.data.length === 0 ? (
            <p className={empty}>No data model found in this capability's files.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {trace.data.map((d) => (
                <li
                  key={`${d.name}${d.at}`}
                  className="flex items-baseline gap-3 px-4 py-1.5 text-xs"
                >
                  <span className="truncate font-medium">{d.name}</span>
                  <CodeRef at={d.at} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </Part>
      <Part
        n={5}
        title="Downstream services"
        line="What it sends to other systems, field by field. The new app must send what the old one sent."
      >
        {trace.contracts.length === 0 ? (
          <div className={box}>
            <p className={empty}>The old app's map shows no call to another system for it.</p>
          </div>
        ) : (
          trace.contracts.map((c) => (
            <div key={c.id} className={box}>
              <div className="space-y-0.5 border-b border-border px-4 py-2">
                <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span className="font-medium">{c.system || c.name}</span>
                  {c.target && <span className="font-mono text-2xs">{c.target}</span>}
                </p>
                <p className="text-2xs text-muted-foreground">
                  {[`Contract ${c.id}`, c.oldAt && `old ${c.oldAt}`, c.newAt && `new ${c.newAt}`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-2xs">
                  {c.replaced
                    ? "Replaced by another design: the new app doesn't make this call and does the job its own way, so it counts as no gap. If this system must still be called, mark it as staying the same under Systems it calls."
                    : c.compared > 0
                      ? `${c.same} of ${c.compared} compared fields send the same value`
                      : "Not compared yet"}
                </p>
              </div>
              <div className="overflow-x-auto scroll-thin">
                <table className="w-full text-left text-xs">
                  <thead className="text-2xs text-muted-foreground">
                    <tr className="border-b border-border">
                      {[
                        "Field",
                        "Type",
                        "Values: old → new → sent",
                        "Old app fills it from",
                        "New app fills it from",
                        "Parity",
                      ].map((h) => (
                        <th key={h} className="px-4 py-1.5 font-normal whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {c.fields.map((fd) => (
                      <tr key={fd.name} className="align-top">
                        <td className="px-4 py-1.5 font-mono text-2xs">{fd.name}</td>
                        <td className="px-4 py-1.5 text-2xs text-muted-foreground">{fd.type}</td>
                        <td className="px-4 py-1.5 font-mono text-2xs">
                          {fd.values.length > 0
                            ? fd.values.map((v) => (
                                <span
                                  key={`${v.legacy}${v.current}`}
                                  className={cn("block", !v.ok && "text-status-failed")}
                                >
                                  {v.legacy ?? "–"} → {v.current ?? "–"} → {v.sent ?? "–"}
                                </span>
                              ))
                            : fd.oldValues.join(", ")}
                        </td>
                        <td className="px-4 py-1.5 text-2xs">{fd.oldFrom}</td>
                        <td className="px-4 py-1.5 text-2xs">{fd.newFrom}</td>
                        <td className="px-4 py-1.5">
                          <Status status={fd.result} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </Part>
    </div>
  );
}

/**
 * What does a feature in the new app: the capability it belongs to, its rules each with the
 * compare's status, the coverage line, and where the compare found its rules done.
 */
function FeatureRules({ feature: f }: { feature: CapabilityTrace["features"][number] }) {
  const c = f.coverage;
  return (
    <span className="block space-y-1" data-testid="studio-trace-feature-rules">
      <span className="flex items-baseline gap-2">
        <span className="truncate">{f.newName || "Not in the new app yet"}</span>
        <Mark mark={f.mark} />
      </span>
      <span
        className={cn(
          "block text-2xs",
          c.missing > 0
            ? "text-status-failed"
            : c.different > 0
              ? "text-amber-600 dark:text-amber-400"
              : "text-muted-foreground",
        )}
      >
        {f.summary}
      </span>
      {f.rules.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {f.rules.map((r) => (
            <span
              key={r.id}
              title={STATUS[r.status].label}
              className="inline-flex items-center gap-1 rounded border border-border px-1 font-mono text-2xs"
            >
              <span className={cn("size-1.5 shrink-0 rounded-[2px]", STATUS[r.status].dot)} />
              {r.id}
            </span>
          ))}
        </span>
      )}
      {f.doneAt.length > 0 && (
        <span className="block">
          <span className="text-2xs text-muted-foreground">Where the compare found it done:</span>
          {f.doneAt.map((at) => (
            <CodeRef key={at} at={at} />
          ))}
        </span>
      )}
    </span>
  );
}

function Rules({ rules }: { rules: TraceRule[] }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const shown = rules.filter((r) => filter === "all" || r.status === filter);
  return (
    <Part
      n={2}
      title="Business rules"
      line="Each rule the old app enforces, checked against the new app. Click a rule to see both sides."
    >
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Rules shown">
        {FILTERS.map((k) => {
          const n = k === "all" ? rules.length : rules.filter((r) => r.status === k).length;
          if (k !== "all" && n === 0) return null;
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              onClick={() => setFilter(k)}
              className={cn(
                "h-6 rounded-md border px-2 text-2xs",
                filter === k
                  ? "border-primary/60 bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {k === "all" ? "All" : STATUS[k].label} <span className="tabular-nums">{n}</span>
            </button>
          );
        })}
      </div>
      <div className={box}>
        {shown.length === 0 ? (
          <p className={empty}>No rules match this filter.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {shown.map((r) => (
              <Fragment key={r.id}>
                <li>
                  <button
                    type="button"
                    aria-expanded={open === r.id}
                    onClick={() => setOpen(open === r.id ? null : r.id)}
                    className="grid w-full grid-cols-[7rem_minmax(0,1fr)_auto] items-baseline gap-x-4 px-4 py-2 text-left text-xs hover:bg-muted/40"
                    data-testid="studio-trace-rule"
                  >
                    <Status status={r.status} />
                    <span className="min-w-0">
                      <span className="mr-1.5 font-mono text-2xs text-muted-foreground">
                        {r.id}
                      </span>
                      {r.text}
                    </span>
                    {/* A rule compared with no point of its own has no link to mark. */}
                    {r.status !== "no-gap" &&
                      r.status !== "unaccounted" &&
                      r.status !== "expected-change" && <Mark mark={r.mark} />}
                  </button>
                  {open === r.id && (
                    <div className="grid gap-3 bg-muted/30 px-4 pb-3 pt-1 md:grid-cols-2">
                      <Says label="Old app does" says={r.oldSays} at={r.oldAt} />
                      <Says
                        label="New app does"
                        says={r.newSays || "Not seen in the new app's code."}
                        at={r.newAt}
                      />
                      {r.unsure && (
                        <p className="text-2xs text-sky-600 dark:text-sky-400 md:col-span-2">
                          Unsure: {r.unsure} It counts as neither a gap nor a match.
                        </p>
                      )}
                      <p className="text-2xs text-muted-foreground md:col-span-2">
                        What happens next: {r.next}
                      </p>
                    </div>
                  )}
                </li>
              </Fragment>
            ))}
          </ul>
        )}
      </div>
    </Part>
  );
}

function Says({ label, says, at }: { label: string; says: string; at: string }) {
  return (
    <div className="space-y-0.5">
      <p className="text-2xs text-muted-foreground">{label}</p>
      <p className="text-xs">{says}</p>
      <CodeRef at={at} />
    </div>
  );
}
