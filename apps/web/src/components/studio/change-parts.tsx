import type { StudioChange } from "@codefactory/contracts";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The pieces a change is shown with: texts side by side, Now and Becomes with the words marked. */

/** Two or more texts side by side, each under a small caption, with no boxes. */
export function Sides({ sides }: { sides: { key: string; label: string; body: ReactNode }[] }) {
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

/** One side of a conflict or dispute, with the button that settles it that way. */
export function Side({ says, onPick }: { says: string; onPick: (() => void) | null }) {
  return (
    <>
      <p>{says}</p>
      {onPick && (
        <Button size="xs" variant="outline" onClick={onPick}>
          Go with this
        </Button>
      )}
    </>
  );
}
