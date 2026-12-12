import {
  SECURITY_SOURCE_NAMES,
  type SecurityFinding,
  type SecurityFindingClaim,
  type SecuritySeverity,
} from "@codefactory/contracts";
import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { blocksFix, ClaimTag } from "./claim-tag";

const SEVERITY_CLASS: Record<SecuritySeverity, string> = {
  critical: "bg-status-failed/15 text-status-failed",
  high: "bg-status-failed/10 text-status-failed",
  medium: "bg-status-waiting/15 text-status-waiting",
  low: "bg-muted text-muted-foreground",
  info: "bg-muted text-muted-foreground",
};

/** One open finding in the Security list, with the fixes that hold it. */
export function FindingRow({
  f,
  checked,
  onCheck,
  claims,
}: {
  f: SecurityFinding;
  checked: boolean;
  onCheck: (on: boolean) => void;
  /** The fixes that hold this finding, newest first. */
  claims: readonly SecurityFindingClaim[];
}) {
  const at = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : f.where;
  const busy = claims.some(blocksFix);
  return (
    <li className="border-b border-border last:border-b-0">
      <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-xs hover:bg-accent/40">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={checked}
          disabled={busy}
          title={busy ? "Already being fixed" : undefined}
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
          {claims.length > 0 && (
            <span className="flex flex-wrap gap-1 pt-0.5">
              {claims.map((c) => (
                <ClaimTag key={`${c.holder}:${c.holderId}`} claim={c} />
              ))}
            </span>
          )}
        </span>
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
