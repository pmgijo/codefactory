import type { StudioParity, StudioParityItem, StudioView } from "@codefactory/contracts";
import { ChevronRight, Loader2 } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { TagPill } from "./review-list";
import type { Tag } from "./review-words";
import { Elapsed } from "./work-progress";

/**
 * The parity check's results, one row per capability: how much of what the old app does this
 * app matches, and each difference opened beside the other side, with where each does it.
 */

const RESULT: Record<StudioParityItem["result"], Tag> = {
  different: { label: "Different", tone: "failed" },
  missing: { label: "Missing here", tone: "waiting" },
  "only-new": { label: "Only in this app", tone: "muted" },
  matches: { label: "Matches", tone: "done" },
};
const ORDER: StudioParityItem["result"][] = ["different", "missing", "only-new", "matches"];

const KIND: Partial<Record<StudioParityItem["kind"], string>> = {
  enum: "values",
  navigation: "way through",
};

const ref = (r: StudioParityItem["legacy"]) => (r ? `${r.path}${r.line ? `:${r.line}` : ""}` : "");

/** The share of the old app's points this app matches, as a whole percent. */
export function parityPercent(items: StudioParityItem[]): number | null {
  const legacy = items.filter((i) => i.result !== "only-new");
  if (legacy.length === 0) return null;
  return Math.round((legacy.filter((i) => i.result === "matches").length / legacy.length) * 100);
}

export function ParityResults({ view }: { view: StudioView }) {
  const caps = view.doc.domains.flatMap((d) =>
    d.capabilities.map((c) => ({ domain: d.name, cap: c })),
  );
  const rows = view.doc.parity
    .map((p) => ({ p, at: caps.find((c) => c.cap.id === p.capabilityId) }))
    .filter((r) => r.at)
    .sort(
      (a, b) =>
        count(b.p, "different") - count(a.p, "different") ||
        (a.at?.cap.name ?? "").localeCompare(b.at?.cap.name ?? ""),
    );
  if (rows.length === 0) return null;
  return (
    <section className="overflow-clip rounded-lg border border-border bg-card">
      <div className="flex h-9 items-center gap-2 border-b border-border bg-muted/70 px-4">
        <span className="text-xs font-semibold">Parity by capability</span>
        <span className="text-2xs text-muted-foreground">
          What the old app does, checked against the new app's code
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {rows.map(({ p, at }) => (
          <ParityRow
            key={p.capabilityId}
            parity={p}
            name={at?.cap.name ?? ""}
            domain={at?.domain ?? ""}
          />
        ))}
      </ul>
    </section>
  );
}

const count = (p: StudioParity, r: StudioParityItem["result"]) =>
  p.items.filter((i) => i.result === r).length;

function ParityRow({
  parity,
  name,
  domain,
}: {
  parity: StudioParity;
  name: string;
  domain: string;
}) {
  const [open, setOpen] = useState(false);
  const pct = parityPercent(parity.items);
  const checking = parity.status === "checking";
  return (
    <li data-testid="studio-parity-row">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-10 w-full items-center gap-3 px-4 text-left text-xs hover:bg-muted/40"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 truncate font-medium">{name}</span>
        <span className="min-w-0 shrink-[2] truncate text-2xs text-muted-foreground">{domain}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {checking ? (
            <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> Checking{" "}
              <Elapsed since={parity.startedAt} />
            </span>
          ) : parity.status === "failed" ? (
            <span className="text-2xs text-status-failed">Couldn't check</span>
          ) : (
            <>
              {count(parity, "different") > 0 && (
                <TagPill
                  tag={{ label: `${count(parity, "different")} different`, tone: "failed" }}
                />
              )}
              {count(parity, "missing") > 0 && (
                <TagPill tag={{ label: `${count(parity, "missing")} missing`, tone: "waiting" }} />
              )}
              {pct !== null && (
                <span className="flex w-28 items-center gap-2">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <span
                      className={cn(
                        "block h-full rounded-full",
                        pct >= 90
                          ? "bg-status-done"
                          : pct >= 60
                            ? "bg-status-waiting"
                            : "bg-status-failed",
                      )}
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                  <span className="w-8 text-right text-2xs tabular-nums text-muted-foreground">
                    {pct}%
                  </span>
                </span>
              )}
            </>
          )}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-border/60 bg-muted/20 px-4 py-3">
          {parity.error && <p className="text-2xs text-status-failed">{parity.error}</p>}
          {parity.items.length === 0 && !parity.error && (
            <p className="text-2xs text-muted-foreground">No points to compare yet.</p>
          )}
          {[...parity.items]
            .sort((a, b) => ORDER.indexOf(a.result) - ORDER.indexOf(b.result))
            .map((i) => (
              <ParityPoint key={i.id} item={i} />
            ))}
        </div>
      )}
    </li>
  );
}

function ParityPoint({ item }: { item: StudioParityItem }) {
  const [open, setOpen] = useState(item.result === "different");
  return (
    <div className="rounded-md border border-border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-8 w-full items-center gap-2 px-3 text-left text-xs"
      >
        <TagPill tag={RESULT[item.result]} />
        <span className="min-w-0 flex-1 truncate font-medium">{item.subject}</span>
        {item.confidence !== "high" && (
          <span className="shrink-0 text-2xs text-muted-foreground">
            {item.confidence} confidence
          </span>
        )}
        <span className="shrink-0 text-2xs text-muted-foreground">
          {item.system ? `to ${item.system}` : (KIND[item.kind] ?? item.kind.replace("-", " "))}
        </span>
      </button>
      {open && (
        <div className="space-y-2.5 border-t border-border/60 px-3 py-2.5 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <Side label="Old app" says={item.legacySays} at={ref(item.legacy)} />
            <Side label="New app" says={item.currentSays} at={ref(item.current)} />
          </div>
          {item.values.length > 0 && <ValueTraces item={item} />}
        </div>
      )}
    </div>
  );
}

function Side({ label, says, at }: { label: string; says: string; at: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-2xs text-muted-foreground">{label}</p>
      <p className="leading-relaxed">
        {says || <span className="text-muted-foreground">Doesn't do it</span>}
      </p>
      {at && <p className="truncate font-mono text-3xs text-muted-foreground">{at}</p>}
    </div>
  );
}

/** Each of the old app's values, what stands for it now, and what an unchanged system is sent. */
export function ValueTraces({ item }: { item: StudioParityItem }) {
  const sends = item.contractId !== "";
  const cell = (v: string | null, none: string) =>
    v === null ? (
      <span className="font-sans text-muted-foreground">{none}</span>
    ) : (
      <span className="whitespace-nowrap">{v}</span>
    );
  return (
    <table className="w-full text-left text-2xs" data-testid="studio-value-traces">
      <thead className="text-muted-foreground">
        <tr className="border-b border-border/60">
          <th className="py-1 pr-3 font-normal">Old app</th>
          <th className="py-1 pr-3 font-normal">New app</th>
          {sends && <th className="py-1 pr-3 font-normal">Sent to {item.system}</th>}
          <th className="py-1 pr-3 font-normal">Where</th>
          <th className="py-1 font-normal">
            <span className="sr-only">Result</span>
          </th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {item.values.map((v) => (
          <tr key={`${v.legacy}|${v.current}|${v.sent}`} className="border-b border-border/40">
            <td className="py-1 pr-3">{cell(v.legacy, "new")}</td>
            <td className="py-1 pr-3">{cell(v.current, "nothing")}</td>
            {sends && <td className="py-1 pr-3">{cell(v.sent, "not converted")}</td>}
            <td
              className="w-full max-w-0 truncate py-1 pr-3 text-muted-foreground"
              title={ref(v.at)}
            >
              {ref(v.at).split("/").at(-1)}
            </td>
            <td className={cn("py-1 font-sans", v.ok ? "text-status-done" : "text-status-failed")}>
              {v.ok ? "OK" : "Fix"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
