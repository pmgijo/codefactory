import {
  compareSeverity,
  type Project,
  SECURITY_FIX_MAX,
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  SecurityFindingKind,
  type SecurityFindingWork,
  type SecuritySeverity,
  type SecuritySource,
  type SecuritySourceReport,
  severityAtLeast,
} from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, RefreshCw, ShieldAlert, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Segmented } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ago } from "@/lib/format";
import { useSecurityFix, useSecurityRefresh, useSecurityReport } from "@/lib/security";
import { cn } from "@/lib/utils";
import { BUSY, FindingWorkBadge } from "./finding-work";

const SEVERITY_CLASS: Record<SecuritySeverity, string> = {
  critical: "bg-status-failed/15 text-status-failed",
  high: "bg-status-failed/10 text-status-failed",
  medium: "bg-status-waiting/15 text-status-waiting",
  low: "bg-muted text-muted-foreground",
  info: "bg-muted text-muted-foreground",
};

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

function FindingRow({
  f,
  checked,
  onCheck,
  work,
  projectId,
}: {
  f: SecurityFinding;
  checked: boolean;
  onCheck: (on: boolean) => void;
  work: SecurityFindingWork | undefined;
  projectId: string;
}) {
  const at = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : f.where;
  // An agent is at it now: another fix would only duplicate that work.
  const busy = work !== undefined && BUSY.has(work.state);
  return (
    <li className="border-b border-border last:border-b-0">
      <label
        className={cn(
          "flex items-start gap-3 px-3 py-2 text-xs",
          busy ? "cursor-default" : "cursor-pointer hover:bg-accent/40",
        )}
      >
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={checked && !busy}
          disabled={busy}
          title={busy ? "An agent is already working on this issue" : undefined}
          onChange={(e) => onCheck(e.target.checked)}
        />
        <span
          className={cn(
            "w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-3xs font-medium uppercase",
            SEVERITY_CLASS[f.severity],
          )}
        >
          {f.severity}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block font-medium">
            {f.title}
            {f.package && (
              <span className="ml-1.5 font-mono font-normal text-muted-foreground">
                {f.package.name}
                {f.package.version ? `@${f.package.version}` : ""}
              </span>
            )}
          </span>
          <span className="block truncate text-3xs text-muted-foreground">
            {[SECURITY_SOURCE_NAMES[f.source], f.kind, at, f.refs.slice(0, 3).join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {f.fix && <span className="block text-3xs text-status-done">{f.fix}</span>}
        </span>
        {work && <FindingWorkBadge work={work} projectId={projectId} />}
        {f.url && (
          <a
            href={f.url}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={`Open ${f.title}`}
            onClick={(e) => e.stopPropagation()}
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </label>
    </li>
  );
}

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
  const fix = useSecurityFix(project.id);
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
            matchesText(f, search.trim().toLowerCase()),
        )
        .sort((a, b) => compareSeverity(a.severity, b.severity)),
    [allFindings, min, source, kind, search],
  );
  const work = useMemo(
    () => new Map((report.data?.work ?? []).map((w) => [`${w.source}:${w.id}`, w])),
    [report.data],
  );
  const busy = (f: SecurityFinding) => {
    const w = work.get(keyOf(f));
    return w !== undefined && BUSY.has(w.state);
  };
  const working = allFindings.filter(busy).length;
  const chosen = findings.filter((f) => picked.has(keyOf(f)) && !busy(f));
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
      for (const f of findings.filter((f) => !busy(f)).slice(0, count)) next.add(keyOf(f));
      return next;
    });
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
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-semibold">Open security issues</h2>
        <div className="flex flex-wrap gap-3 text-3xs">
          {report.data?.sources.map((part) => (
            <SourceState key={part.source} part={part} />
          ))}
          {working > 0 && (
            <span className="text-status-running">{working} being worked on by agents</span>
          )}
        </div>
        {report.data && (
          <span
            className="ml-auto text-3xs text-muted-foreground"
            title={`Read ${new Date(report.data.fetchedAt).toLocaleString()}. Refresh reads the tools again.`}
          >
            Last read {ago(report.data.fetchedAt)}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 overflow-x-auto pb-1 scroll-thin">
        <fieldset aria-label="Filter by source" className="shrink-0">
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
        <Input
          aria-label="Search security issues"
          placeholder="Search issues"
          title="Search title, package, file, ID or fix"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-40 shrink-0"
        />
        <select
          aria-label="Filter by category"
          value={kind}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "all") setKind(value);
            else setKind(SecurityFindingKind.parse(value));
          }}
          className="h-8 shrink-0 rounded-lg border border-input bg-background px-2 text-sm"
        >
          <option value="all">All categories</option>
          {SecurityFindingKind.options.map((value) => (
            <option key={value} value={value}>
              {KIND_LABELS[value]}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          size="sm"
          disabled={findings.length === 0 || fix.isPending}
          onClick={() => selectFirst(10)}
          aria-describedby="security-selection-help"
          title="Replace visible selections with the first 10; hidden selections are kept."
        >
          Select first 10
        </Button>
        <Button
          variant="outline"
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
          variant="ghost"
          disabled={refresh.isPending || report.isFetching}
          onClick={() => refresh.mutate()}
          aria-label="Read the issues again"
          title="Read the issues from Snyk, Wiz and SonarQube again now"
        >
          <RefreshCw
            className={cn((refresh.isPending || report.isFetching) && "motion-safe:animate-spin")}
          />
        </Button>
      </div>
      {report.isLoading ? (
        <p className="text-xs text-muted-foreground">Reading the open issues…</p>
      ) : report.isError ? (
        <p className="text-xs text-status-failed">{String(report.error.message)}</p>
      ) : findings.length === 0 ? (
        <p className="text-xs text-muted-foreground">No open issues match these filters.</p>
      ) : (
        <ul className="overflow-hidden rounded-lg border border-border">
          {findings.map((f) => (
            <FindingRow
              key={keyOf(f)}
              f={f}
              checked={picked.has(keyOf(f))}
              onCheck={(on) => toggle(f, on)}
              work={work.get(keyOf(f))}
              projectId={project.id}
            />
          ))}
        </ul>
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
        <Button
          size="sm"
          className="ml-auto"
          disabled={chosen.length === 0 || chosen.length > SECURITY_FIX_MAX || fix.isPending}
          onClick={start}
        >
          <Wrench /> Fix {chosen.length || ""} with a session
        </Button>
      </div>
    </section>
  );
}
