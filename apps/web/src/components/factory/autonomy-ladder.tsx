import type { AutonomyMode } from "@codefactory/contracts";
import { Hand, Handshake, type LucideIcon, Moon, Workflow } from "lucide-react";
import { type KeyboardEvent, useRef } from "react";
import { cn } from "@/lib/utils";
import { MODES } from "./meta";

/** One icon per rung, from "you do it" to "it runs while you are away". */
const ICON: Record<AutonomyMode, LucideIcon> = {
  manual: Hand,
  assisted: Handshake,
  software_factory: Workflow,
  dark_factory: Moon,
};

/**
 * The autonomy ladder (§10.1) as connected nodes: a circle per mode on a line that fills up to
 * the chosen one, so the climb is visible at a glance. Each node is a button (arrow keys move
 * along the line). Nothing is saved here: the parent decides what a pick does.
 */
export function AutonomyLadder({
  value,
  current,
  onChange,
}: {
  /** The mode picked now. */
  value: AutonomyMode;
  /** The mode the project runs in, marked on its node. */
  current: AutonomyMode;
  onChange: (mode: AutonomyMode) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const index = Math.max(
    0,
    MODES.findIndex((m) => m.id === value),
  );
  const progress = MODES.length > 1 ? (index / (MODES.length - 1)) * 100 : 0;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : event.key === "Home"
            ? -MODES.length
            : event.key === "End"
              ? MODES.length
              : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = Math.min(MODES.length - 1, Math.max(0, index + step));
    const mode = MODES[next];
    if (!mode) return;
    onChange(mode.id);
    group.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  };

  return (
    <div className="px-1" data-testid="autonomy-ladder" data-progress={Math.round(progress)}>
      <div className="mb-2 flex justify-between text-3xs tracking-wide text-muted-foreground uppercase">
        <span>You drive</span>
        <span>CodeFactory drives</span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a row of toggle buttons, not a form fieldset */}
      <div
        ref={group}
        role="group"
        aria-label="Autonomy mode"
        onKeyDown={move}
        className="relative grid grid-cols-4"
      >
        {/* The line runs between the centres of the first and last node. */}
        <div
          aria-hidden
          className="absolute top-5 right-[12.5%] left-[12.5%] h-0.5 -translate-y-1/2 rounded-full bg-border"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
            style={{ width: `${progress}%` }}
          />
        </div>
        {MODES.map((m, i) => {
          const Icon = ICON[m.id];
          const picked = i === index;
          const reached = i <= index;
          return (
            <div key={m.id} className="relative flex flex-col items-center gap-1.5">
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onChange(m.id)}
                className={cn(
                  "group flex min-w-0 flex-col items-center gap-1.5 rounded-lg px-1 pb-1 outline-none",
                  "focus-visible:ring-2 focus-visible:ring-primary/50",
                )}
              >
                <span
                  className={cn(
                    "relative flex size-10 items-center justify-center rounded-full border-2 bg-card transition-all duration-300 motion-reduce:transition-none",
                    reached
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border text-muted-foreground group-hover:border-primary/50 group-hover:text-foreground",
                    picked && "scale-110 shadow-md ring-4 ring-primary/20",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </span>
                <span
                  className={cn(
                    "max-w-[7rem] text-center text-2xs leading-tight transition-colors",
                    picked ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {m.label}
                </span>
              </button>
              {current === m.id && (
                <span className="rounded-full border border-border bg-background px-1.5 text-3xs text-muted-foreground">
                  Current
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
