import type { StudioChange, StudioRisk } from "@codefactory/contracts";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The pieces a change is shown with: texts side by side, Now and Becomes with the words marked. */

/** Two or more texts side by side, each under a small caption, with no boxes. */
function Sides({ sides }: { sides: { key: string; label: string; body: ReactNode }[] }) {
  return (
    <div className={cn("grid gap-x-6 gap-y-3", sides.length > 1 && "sm:grid-cols-2")}>
      {sides.map((s) => (
        <div key={s.key} className="min-w-0 space-y-1">
          <p className="text-2xs text-muted-foreground">{s.label}</p>
          {s.body}
        </div>
      ))}
    </div>
  );
}

/**
 * A text with the words the other side doesn't have marked: struck through on the old side,
 * highlighted on the new, so what accepting changes stands out.
 */
function Marked({ text, other, old }: { text: string; other: string | null; old: boolean }) {
  const theirs = new Set((other ?? "").toLowerCase().split(/\s+/));
  // Each word keyed by where it starts in the text, since words repeat.
  let offset = 0;
  return (
    <p className={cn("whitespace-pre-wrap", old && "text-muted-foreground")}>
      {text.split(/(\s+)/).map((w) => {
        const at = offset;
        offset += w.length;
        const changed = other !== null && w.trim() && !theirs.has(w.toLowerCase());
        return changed ? (
          <span
            key={`w${at}`}
            className={
              old
                ? "line-through decoration-status-failed/60"
                : "rounded-[3px] bg-status-done/20 px-0.5 text-foreground"
            }
          >
            {w}
          </span>
        ) : (
          w
        );
      })}
    </p>
  );
}

export function Before({ change }: { change: StudioChange }) {
  const sides = [
    ...(change.before
      ? [
          {
            key: "now",
            label: "Now",
            body: <Marked text={change.before} other={change.after} old />,
          },
        ]
      : []),
    ...(change.after
      ? [
          {
            key: "after",
            label: change.before ? "Becomes" : "Adds",
            body: <Marked text={change.after} other={change.before} old={false} />,
          },
        ]
      : []),
  ];
  return sides.length > 0 ? <Sides sides={sides} /> : null;
}

/** Why a question is the person's, by what a wrong answer puts at risk. */
export const RISK: Record<StudioRisk, string> = {
  money: "You're asked because a wrong answer could cost money.",
  law: "You're asked because it touches the law or your policies.",
  access: "You're asked because it decides who can see or change what.",
  promise: "You're asked because it's a promise to the people who use this.",
};

/**
 * The answers to a question, one under the other, each a row with its own button. A specialist can
 * offer more than one, so an option is known by its key, never by who said it.
 */
export function Options({
  options,
  onPick,
}: {
  options: { key: string; from: string; says: string; recommended?: boolean }[];
  onPick: ((key: string) => void) | null;
}) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
      {options.map((o) => (
        <li key={o.key} className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="leading-relaxed">{o.says}</p>
            <p className="text-2xs text-muted-foreground">
              {o.recommended && (
                <span className="font-medium text-status-done">Recommended · </span>
              )}
              {o.from}
            </p>
          </div>
          {onPick && (
            <Button
              size="sm"
              variant={o.recommended ? "default" : "outline"}
              className="shrink-0"
              aria-label={`Choose: ${o.says}`}
              onClick={() => onPick(o.key)}
            >
              Choose
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
