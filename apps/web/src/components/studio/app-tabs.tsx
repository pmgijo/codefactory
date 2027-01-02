import {
  inFocus,
  notApplicableRules,
  parityResults,
  type StudioView,
} from "@codefactory/contracts";
import { GitBranch, GitCompareArrows, Globe } from "lucide-react";
import { useProject } from "@/lib/queries";
import { cn } from "@/lib/utils";

export type AppTab = "older" | "code" | "parity";

/** The new app is always the project itself: its repository, or its name when it's a local folder. */
export function useRepoName(projectId: string): string {
  const project = useProject(projectId);
  return project?.kind === "github"
    ? `${project.github.owner}/${project.github.repo}`
    : (project?.name ?? "This project");
}

/** Where the old app is read from: its website, its code, or both. */
function oldAppAt(view: StudioView): string {
  const site = view.doc.currentApp?.url ?? view.doc.sources.find((s) => s.kind === "site")?.url;
  const code = view.doc.sources.some((s) => s.kind === "legacy");
  const parts = [site ? new URL(site).host : "", code ? (site ? "its code" : "Its code") : ""];
  return parts.filter(Boolean).join(" and ") || "Not added yet";
}

/** Where parity stands, in a few words, for its tab. */
function parityAt(view: StudioView): string {
  const match = view.doc.legacyMatch;
  if (match?.status === "matching") return `Matching… ${match.step ?? ""}`.trim();
  if (match?.status !== "done") return "Once both apps are read and matched";
  // Only capabilities in the project's focus count.
  const caps = new Map(view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  const done = view.doc.parity.filter(
    (p) => parityResults(p) && inFocus(caps.get(p.capabilityId)?.scope, view.doc.focus),
  );
  if (done.length === 0) return "Matched, not compared yet";
  // Points about features marked not applicable don't count.
  const skip = notApplicableRules(view.legacy.inventory);
  const items = done
    .flatMap((p) => p.items)
    .filter((i) => i.result !== "only-new" && !(i.ruleId && skip.has(i.ruleId)));
  const same = items.filter((i) => i.result === "matches").length;
  return items.length ? `${Math.round((same / items.length) * 100)}% of rules match` : "Compared";
}

/**
 * The two apps of a modernisation in What exists, as wide tabs: each says what it is and where it
 * points, so it's clear which is the one people use today and which is being built.
 */
export function AppTabs({
  projectId,
  view,
  tab,
  onPick,
}: {
  projectId: string;
  view: StudioView;
  tab: AppTab;
  onPick: (tab: AppTab) => void;
}) {
  const repo = useRepoName(projectId);
  const tabs = [
    { key: "older", label: "Old app", what: "Used today", at: oldAppAt(view), icon: Globe },
    { key: "code", label: "New app", what: "Built so far", at: repo, icon: GitBranch },
    {
      key: "parity",
      label: "Gap analysis",
      what: "Old against new: its own step",
      at: parityAt(view),
      icon: GitCompareArrows,
    },
  ] as const;
  return (
    <div
      className="mx-5 mt-3 mb-1.5 grid shrink-0 grid-cols-3 gap-2"
      role="tablist"
      aria-label="Apps"
    >
      {tabs.map((t) => {
        const on = tab === t.key;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            aria-label={t.label}
            onClick={() => onPick(t.key)}
            className={cn(
              "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left shadow-xs transition-colors",
              on
                ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                : "border-foreground/20 bg-card hover:border-foreground/45 hover:bg-accent",
            )}
          >
            <span
              className={cn(
                "hidden size-7 shrink-0 items-center justify-center rounded-md sm:flex",
                on ? "bg-primary/20 text-primary" : "bg-muted text-foreground/70",
              )}
            >
              <t.icon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className={cn("text-[13px] font-semibold", on && "text-primary")}>
                  {t.label}
                </span>
                <span className="text-2xs text-muted-foreground">{t.what}</span>
              </span>
              <span className="block truncate text-2xs text-muted-foreground" title={t.at}>
                {t.at}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
