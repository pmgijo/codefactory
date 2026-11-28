import type { ContextDraftCheck, ContextImport } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { SectionLabel } from "@/components/common/bits";
import { platform } from "@/lib/platform";

/** The parts of a card's detail sheet on the import view (§12.7). */

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 text-[12.5px]">
      <dt className="w-20 shrink-0 text-2xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

export function SessionLink({ id, label }: { id: string | null; label: string }) {
  if (!id) return <span className="text-muted-foreground">—</span>;
  return (
    <Link
      to="/sessions/$sessionId"
      params={{ sessionId: id }}
      className="text-primary hover:underline"
    >
      {label}
    </Link>
  );
}

/** The pages a card was made from, each a link to the page on its site. */
export function Pages({ imp, ids }: { imp: ContextImport; ids: readonly string[] }) {
  const pages = imp.pages.filter((p) => ids.includes(p.id));
  if (pages.length === 0) return null;
  return (
    <section>
      <SectionLabel className="mb-1.5">Source pages</SectionLabel>
      <ul className="space-y-1" data-testid="import-sheet-pages">
        {pages.map((p) => (
          <li key={p.id} className="flex min-w-0 items-baseline gap-2 text-[12.5px]">
            <span className="shrink-0 font-mono text-3xs text-muted-foreground">{p.id}</span>
            <button
              type="button"
              onClick={() => platform.openExternal(p.url)}
              className="inline-flex min-w-0 items-center gap-1 text-left text-primary hover:underline"
              title={p.url}
            >
              <span className="truncate">{p.title || p.url}</span>
              <ExternalLink className="size-3 shrink-0" aria-hidden />
            </button>
            {p.masked > 0 && (
              <span
                className="shrink-0 text-3xs text-status-waiting"
                title="Secret-looking values were masked before the page was stored"
              >
                {p.masked} masked
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What a check found, one finding each with the draft's words it is about. */
export function Findings({ check }: { check: ContextDraftCheck }) {
  return (
    <>
      {check.note && <p className="mb-1.5 text-2xs text-muted-foreground">{check.note}</p>}
      <ul className="space-y-1.5" data-testid="check-findings">
        {check.findings.map((f) => (
          <li
            key={`${f.kind}:${f.detail}`}
            className="rounded-md border border-status-failed/30 bg-status-failed/[0.05] px-2 py-1.5 text-[12.5px]"
          >
            <span className="mr-1.5 rounded bg-status-failed/12 px-1 text-3xs text-status-failed uppercase">
              {f.kind.replace("_", " ")}
            </span>
            {f.detail}
            {f.quote && (
              <blockquote className="mt-1 border-l-2 border-border pl-2 text-2xs text-muted-foreground">
                {f.quote}
              </blockquote>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
