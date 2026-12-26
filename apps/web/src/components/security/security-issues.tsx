import {
  compareSeverity,
  type Project,
  SECURITY_FIX_MAX,
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  SecurityFindingKind,
  type SecuritySeverity,
  type SecuritySource,
  type SecuritySourceReport,
  severityAtLeast,
} from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { RefreshCw, RotateCcw, Search, ShieldAlert, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Segmented } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  useSecurityClaims,
  useSecurityFix,
  useSecurityRefresh,
  useSecurityReport,
  useSecurityReset,
} from "@/lib/security";
import { cn } from "@/lib/utils";
import { blocksFix, claimsByKey } from "./claim-tag";
import { FindingRow } from "./finding-row";

const keyOf = (f: SecurityFinding) => `${f.source}:${f.id}`;

const KIND_LABELS: Record<SecurityFindingKind, string> = {
  dependency: "Dependency",
  code: "Code",
  secret: "Secret",
  iac: "Infrastructure as code",
  license: "License",
  other: "Other",
};

function matchesText(f: SecurityFinding, query: string): boolean {
  return [
    f.title,
    f.id,
    f.kind,
    SECURITY_SOURCE_NAMES[f.source],
    f.package?.name,
    f.package?.version,
    f.file,
    f.where,
    f.fix,
    ...f.refs,
  ].some((value) => value?.toLowerCase().includes(query));
}

function SourceState({ part }: { part: SecuritySourceReport }) {
  const name = SECURITY_SOURCE_NAMES[part.source];
  if (part.state === "ok") {
    return (
      <span>
        {name}: {part.total} open
        {part.error && <span className="text-status-waiting"> · {part.error}</span>}
      </span>
    );
  }
  if (part.state === "error") {
    return (
      <span className="text-status-failed">
        {name}: {part.error}
      </span>
    );
  }
  return (
    <span className="text-muted-foreground">
      {name}: {part.state === "unlinked" ? "not linked" : "not set up"}
    </span>
  );
}

/** Rows the list shows at once: SonarQube alone can report thousands of issues. */
const LISTED = 500;

/**
 * Project page › Security (`docs/security-issues.md`): the open issues Snyk, Wiz and SonarQube
 * report for the repository, most severe first. Tick some and an agent session fixes them in one
 * pull request; the "Fix Snyk/Wiz/SonarQube issues" automations do the same on a schedule, a
 * batch at a time.
 */
export function ProjectSecurity({ project }: { project: Project }) {
  const linked = Boolean(project.security || project.sonar);
  const report = useSecurityReport(project.id, linked);
  const refresh = useSecurityRefresh(project.id);
  const reset = useSecurityReset(project.id);
  const fix = useSecurityFix(project.id);
  const claimsQuery = useSecurityClaims(project.id, linked);
  const claims = useMemo(() => claimsByKey(claimsQuery.data?.claims ?? []), [claimsQuery.data]);
  const claimsOf = (f: SecurityFinding) => claims.get(keyOf(f)) ?? [];
  const [hideClaimed, setHideClaimed] = useState(false);
  const navigate = useNavigate();
  const [min, setMin] = useState<SecuritySeverity>("medium");
  const [source, setSource] = useState<SecuritySource | "all">("all");
  const [kind, setKind] = useState<SecurityFindingKind | "all">("all");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const allFindings = useMemo(
    () => (report.data?.sources ?? []).flatMap((s) => s.findings),
    [report.data],
  );
  const findings = useMemo(
    () =>
      allFindings
        .filter(
          (f) =>
            (source === "all" || f.source === source) &&
            (kind === "all" || f.kind === kind) &&
            severityAtLeast(f.severity, min) &&
            matchesText(f, search.trim().toLowerCase()) &&
            !(hideClaimed && claims.has(keyOf(f))),
        )
        .sort((a, b) => compareSeverity(a.severity, b.severity)),
    [allFindings, min, source, kind, search, hideClaimed, claims],
  );
  const chosen = findings.filter((f) => picked.has(keyOf(f)) && !claimsOf(f).some(blocksFix));
  const claimedCount = allFindings.filter((f) => claims.has(keyOf(f))).length;
  const hiddenCount = allFindings.filter((f) => picked.has(keyOf(f))).length - chosen.length;
  const toggle = (f: SecurityFinding, on: boolean) =>
    setPicked((all) => {
      const next = new Set(all);
      if (on) next.add(keyOf(f));
      else next.delete(keyOf(f));
      return next;
    });
  const selectFirst = (count: number) =>
    setPicked((all) => {
      const next = new Set(all);
      for (const f of findings) next.delete(keyOf(f));
      const free = findings.filter((f) => !claimsOf(f).some(blocksFix));
      for (const f of free.slice(0, count)) next.add(keyOf(f));
      return next;
    });
  const resetHeld = () => {
    if (
      window.confirm(
        "Free every issue held by a fix with no open pull request and no session at work, merged ones included, so the factory can take them again? Unfinished factory batches are marked rejected.",
      )
    )
      reset.mutate();
  };
  const start = () =>
    fix.mutate(
      { findings: chosen.map((f) => ({ source: f.source, id: f.id })) },
      {
        onSuccess: ({ sessionId }) => {
          setPicked(new Set());
          toast.success("Started a session to fix them");
          void navigate({ to: "/sessions/$sessionId", params: { sessionId } });
        },
      },
    );

  if (!linked) {
    return (
      <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm">
        <ShieldAlert className="mx-auto mb-2 size-6 text-muted-foreground" />
        <p className="font-medium">Not linked to Snyk, Wiz or SonarQube</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Link this repository in{" "}
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            search={{ tab: "settings" }}
            className="underline"
          >
            its Settings
          </Link>{" "}
          to list the open issues they report here.
        </p>
      </div>
    );
  }

  return (
    <section className="space-y-3" data-testid="project-security-issues">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm font-semibold">Open security issues</h2>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-3xs text-muted-foreground">
            {report.data?.sources.map((part) => (
              <SourceState key={part.source} part={part} />
            ))}
            {claimedCount > 0 && <span>{claimedCount} being fixed or recently fixed</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={reset.isPending}
            onClick={resetHeld}
            title="Free every issue held by a fix with no open pull request and no session at work"
          >
            <RotateCcw /> Reset
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={refresh.isPending || report.isFetching}
            onClick={() => refresh.mutate()}
            title="Read the issues again"
          >
            <RefreshCw
              className={cn((refresh.isPending || report.isFetching) && "motion-safe:animate-spin")}
            />
            Refresh
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card/50 p-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search security issues"
            placeholder="Search issues"
            title="Search title, package, file, ID or fix"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <fieldset aria-label="Filter by source">
          <Segmented<SecuritySource | "all">
            value={source}
            onChange={setSource}
            options={[
              { value: "all", label: "All sources" },
              { value: "snyk", label: SECURITY_SOURCE_NAMES.snyk },
              { value: "sonar", label: SECURITY_SOURCE_NAMES.sonar },
              { value: "wiz", label: SECURITY_SOURCE_NAMES.wiz },
            ]}
          />
        </fieldset>
        <fieldset aria-label="Filter by severity">
          <Segmented<SecuritySeverity>
            value={min}
            onChange={setMin}
            options={[
              { value: "critical", label: "Critical" },
              { value: "high", label: "High+" },
              { value: "medium", label: "Medium+" },
              { value: "info", label: "All" },
            ]}
          />
        </fieldset>
        <select
          aria-label="Filter by category"
          value={kind}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "all") setKind(value);
            else setKind(SecurityFindingKind.parse(value));
          }}
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
        >
          <option value="all">All categories</option>
          {SecurityFindingKind.options.map((value) => (
            <option key={value} value={value}>
              {KIND_LABELS[value]}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="size-3.5 accent-primary"
            checked={hideClaimed}
            onChange={(e) => setHideClaimed(e.target.checked)}
          />
          Hide being fixed
        </label>
      </div>
      {report.isLoading ? (
        <p className="text-xs text-muted-foreground">Reading the open issues…</p>
      ) : report.isError ? (
        <p className="text-xs text-status-failed">{String(report.error.message)}</p>
      ) : findings.length === 0 ? (
        <p className="text-xs text-muted-foreground">No open issues match these filters.</p>
      ) : (
        <>
          <ul className="overflow-hidden rounded-lg border border-border">
            {findings.slice(0, LISTED).map((f) => (
              <FindingRow
                key={keyOf(f)}
                f={f}
                checked={picked.has(keyOf(f))}
                onCheck={(on) => toggle(f, on)}
                claims={claimsOf(f)}
              />
            ))}
          </ul>
          {findings.length > LISTED && (
            <p className="text-3xs text-muted-foreground">
              Showing the {LISTED} most severe of {findings.length}. Search or filter to see others.
            </p>
          )}
        </>
      )}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3 shadow-md">
        <div className="min-w-0 flex-1 text-3xs text-muted-foreground" aria-live="polite">
          <p>
            {fix.isPending
              ? "Starting the fix session…"
              : chosen.length > SECURITY_FIX_MAX
                ? `Pick at most ${SECURITY_FIX_MAX} visible issues for one session.`
                : chosen.length === 0
                  ? "Tick a visible issue to start a fix session."
                  : "An agent fixes the visible ticked issues in one pull request. They are marked resolved after the next scan of the default branch."}
          </p>
          {hiddenCount > 0 && (
            <p>
              {hiddenCount} selected {hiddenCount === 1 ? "issue is" : "issues are"} hidden by
              filters and won't be sent.
            </p>
          )}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={findings.length === 0 || fix.isPending}
            onClick={() => selectFirst(10)}
            aria-describedby="security-selection-help"
            title="Replace visible selections with the first 10; hidden selections are kept."
          >
            Select first 10
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={findings.length === 0 || fix.isPending}
            onClick={() => selectFirst(20)}
            aria-describedby="security-selection-help"
            title="Replace visible selections with the first 20; hidden selections are kept."
          >
            Select first 20
          </Button>
          <span id="security-selection-help" className="sr-only">
            Replaces visible selections, most severe first. Hidden selections are kept.
          </span>
          <Button
            size="sm"
            disabled={chosen.length === 0 || chosen.length > SECURITY_FIX_MAX || fix.isPending}
            onClick={start}
          >
            <Wrench /> Fix {chosen.length || ""} with a session
          </Button>
        </div>
      </div>
    </section>
  );
}
