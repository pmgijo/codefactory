import type { ContextDraftCheck } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Findings } from "@/components/context-import/sheet-parts";

/**
 * How a draft's check against its source pages went (§12.7), above the draft under review: a
 * pass, or the findings of a check that failed twice. Nothing for a draft no import checked.
 * A pass is an agent's reading, not a guarantee: the person still decides.
 */
export function DraftCheckBanner({
  projectId,
  check,
}: {
  projectId: string;
  check: ContextDraftCheck | null;
}) {
  if (!check) return null;
  const board = (
    <Link
      to="/projects/$projectId/context/imports/$importId"
      params={{ projectId, importId: check.importId }}
      className="text-primary hover:underline"
    >
      Open its import
    </Link>
  );
  if (check.verdict === "pass") {
    return (
      <div
        className="flex shrink-0 items-start gap-2 border-b border-status-done/25 bg-status-done/[0.06] px-4 py-2 text-2xs"
        data-testid="draft-check"
        data-verdict="pass"
      >
        <ShieldCheck className="mt-px size-3.5 shrink-0 text-status-done" aria-hidden />
        <span>
          A separate agent compared this draft with its source pages and found nothing the pages
          don't say{check.round > 0 ? ", after one revision" : ""}. {board}
        </span>
      </div>
    );
  }
  return (
    <div
      className="shrink-0 border-b border-status-failed/30 bg-status-failed/[0.06] px-4 py-2 text-2xs"
      data-testid="draft-check"
      data-verdict="fail"
    >
      <p className="mb-1.5 flex items-start gap-2">
        <ShieldAlert className="mt-px size-3.5 shrink-0 text-status-failed" aria-hidden />
        <span>
          This draft failed its check against the source pages twice. Fix what is listed, or reject
          it. {board}
        </span>
      </p>
      <Findings check={check} />
    </div>
  );
}
