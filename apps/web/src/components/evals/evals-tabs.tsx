import { cn } from "@/lib/utils";

/** The Evals page's tabs, and the switch between its two ground truths. */

export type EvalsTab = "truth" | "audit";

export const EVALS_TABS: { id: EvalsTab; label: string; about: string }[] = [
  {
    id: "truth",
    label: "Ground truth",
    about: "Your own verdicts, the compare and matching scored against them",
  },
  {
    id: "audit",
    label: "Audit",
    about: "A second agent re-checks a sample of every step's results against the code",
  },
];

export type TruthKind = "gaps" | "mapping";

export const TRUTH_KINDS: { id: TruthKind; label: string }[] = [
  { id: "gaps", label: "Gap analysis" },
  { id: "mapping", label: "Feature to capability" },
];

/** A row of tabs, the chosen one underlined. */
export function EvalsTabs<T extends string>({
  tabs,
  value,
  onChange,
  testId,
}: {
  tabs: { id: T; label: string; about?: string }[];
  value: T;
  onChange: (id: T) => void;
  testId?: string;
}) {
  return (
    <div role="tablist" className="flex gap-1 border-b border-border" data-testid={testId}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === value}
          title={t.about}
          onClick={() => onChange(t.id)}
          data-testid={`${testId ?? "tab"}-${t.id}`}
          className={cn(
            "-mb-px border-b-2 px-3 py-1.5 text-xs",
            t.id === value
              ? "border-primary font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
