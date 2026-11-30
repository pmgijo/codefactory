import type { FactsChange, ProjectFacts } from "@codefactory/contracts";
import type { ReactNode } from "react";
import { SectionLabel } from "@/components/common/bits";
import { cn } from "@/lib/utils";

/** One fact: what was found, and the file it was read from. */
function Row({ label, value, source }: { label: ReactNode; value: ReactNode; source?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,14rem)] items-baseline gap-3 px-3.5 py-1.5 text-[13px] max-sm:grid-cols-1 max-sm:gap-0.5">
      <span className="truncate text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{value}</span>
      {source ? (
        <code className="truncate font-mono text-2xs text-muted-foreground" title={source}>
          {source}
        </code>
      ) : (
        <span />
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode[] }) {
  const rows = children.filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <div className="py-1">
      <div className="px-3.5 pt-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground/80">
        {title}
      </div>
      {rows}
    </div>
  );
}

const mono = (text: string) => <code className="font-mono text-xs">{text}</code>;

/** What the scan read, each fact with its source file (§12.8). */
export function FactsSection({ facts }: { facts: ProjectFacts }) {
  const empty =
    facts.languages.length === 0 && facts.packageManagers.length === 0 && facts.ci.length === 0;
  return (
    <section aria-label="Facts" data-testid="ground-truth-facts">
      <SectionLabel className="mb-2">Facts</SectionLabel>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        {empty ? (
          <p className="px-3.5 py-3 text-[13px] text-muted-foreground">
            The scan found no manifests it knows: no package.json, lockfile, go.mod, Cargo.toml,
            pyproject.toml or CI workflow within five folders of the root.
          </p>
        ) : (
          <>
            <Group title="Languages">
              {facts.languages.map((l) => (
                <Row key={l.name} label={l.name} value="present" source={l.source.path} />
              ))}
              {facts.typescript && (
                <Row
                  key="ts"
                  label="TypeScript version"
                  value={
                    <>
                      {facts.typescript.resolved ?? "not resolved"}
                      {facts.typescript.declared && (
                        <span className="text-muted-foreground">
                          {" "}
                          · declared {facts.typescript.declared}
                        </span>
                      )}
                    </>
                  }
                  source={facts.typescript.source.path}
                />
              )}
            </Group>
            <Group title="Package managers">
              {facts.packageManagers.map((p) => (
                <Row
                  key={p.source.path}
                  label={p.name}
                  value={p.version ?? "version not pinned"}
                  source={p.source.path}
                />
              ))}
            </Group>
            <Group title="Workspace">
              {facts.workspaces
                ? [
                    <Row
                      key="ws"
                      label={facts.workspaces.tool}
                      value={mono(facts.workspaces.patterns.join(", "))}
                      source={facts.workspaces.source.path}
                    />,
                    ...facts.workspaces.packages.map((p) => (
                      <Row
                        key={p.path}
                        label={p.name ?? "(unnamed)"}
                        value={mono(p.path)}
                        source={`${p.path}/package.json`}
                      />
                    )),
                  ]
                : []}
            </Group>
            <Group title="Scripts">
              {facts.scripts.map((s) => (
                <Row
                  key={`${s.package}:${s.name}`}
                  label={s.package === "." ? s.name : `${s.name} (${s.package})`}
                  value={mono(s.command)}
                  source={s.source.path}
                />
              ))}
            </Group>
            <Group title="Linters, type checkers and test runners">
              {facts.tools.map((t) => (
                <Row
                  key={`${t.tool}:${t.role}`}
                  label={t.tool}
                  value={<span className="text-muted-foreground">{t.role}</span>}
                  source={t.config ?? t.source.path}
                />
              ))}
            </Group>
            <Group title="CI">
              {facts.ci.flatMap((wf) =>
                wf.jobs.map((j) => (
                  <Row
                    key={`${wf.workflow}:${j.id}`}
                    label={j.name ?? j.id}
                    value={j.runs.length > 0 ? mono(j.runs.join(" · ")) : "no run steps"}
                    source={wf.workflow}
                  />
                )),
              )}
            </Group>
            <Group title="Where tests live">
              {facts.testLocations.map((t) => (
                <Row key={t.pattern} label={mono(t.pattern)} value="" source={t.source.path} />
              ))}
            </Group>
          </>
        )}
        {facts.limits.length > 0 && (
          <ul
            className="space-y-0.5 px-3.5 py-2 text-2xs text-muted-foreground"
            data-testid="ground-truth-limits"
          >
            {facts.limits.map((l) => (
              <li key={l}>Not read: {l}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** What the last scan that changed something changed. */
export function ChangesSection({ changes }: { changes: FactsChange }) {
  return (
    <section aria-label="What changed" data-testid="ground-truth-changes">
      <SectionLabel className="mb-2">
        What changed
        {changes.from && changes.to && (
          <span className="ml-2 font-mono normal-case text-muted-foreground">
            {changes.from.slice(0, 7)} → {changes.to.slice(0, 7)}
          </span>
        )}
      </SectionLabel>
      <ul className="divide-y divide-border rounded-xl border border-status-waiting/30 bg-status-waiting/[0.04] text-[13px]">
        {changes.changes.map((c) => (
          <li
            key={`${c.kind}:${c.fact}`}
            className="flex flex-wrap items-baseline gap-x-2 px-3.5 py-1.5"
          >
            <span
              className={cn(
                "w-16 shrink-0 text-2xs uppercase",
                c.kind === "added" && "text-status-done",
                c.kind === "removed" && "text-status-failed",
                c.kind === "changed" && "text-status-waiting",
              )}
            >
              {c.kind}
            </span>
            <span className="font-medium">{c.fact}</span>
            <span className="min-w-0 break-words text-muted-foreground">
              {c.before !== null && c.after !== null
                ? `${c.before} → ${c.after}`
                : (c.after ?? c.before)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
