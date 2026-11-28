import { FileText, Globe, ListTree, ScanSearch, ShieldCheck, UserRound } from "lucide-react";
import type { ReactNode } from "react";

const STEPS: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <Globe />, title: "Collect", text: "One agent reads the pages in a browser." },
  { icon: <ListTree />, title: "Plan", text: "Another groups them into topics." },
  { icon: <FileText />, title: "Write", text: "One agent per topic writes a draft." },
  {
    icon: <ScanSearch />,
    title: "Check",
    text: "A different agent checks each draft against its pages.",
  },
  {
    icon: <UserRound />,
    title: "You review",
    text: "Nothing reaches an agent until you approve it.",
  },
];

/**
 * What an import does, step by step, beside the form that starts it (§12.7), so the promise that
 * a person approves every draft is read while filling it in.
 */
export function ImportSteps() {
  return (
    <aside
      className="rounded-xl border border-border bg-card lg:sticky lg:top-0"
      data-testid="import-steps"
    >
      <div className="flex items-center gap-2 px-4 pt-4 pb-2 text-[13px] font-medium">
        <ShieldCheck className="size-4 text-primary" /> What happens
      </div>
      <ol className="divide-y divide-border">
        {STEPS.map((s) => (
          <li key={s.title} className="flex items-start gap-3 px-4 py-3">
            <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{s.icon}</span>
            <div className="min-w-0">
              <div className="text-[13px] font-medium">{s.title}</div>
              <div className="text-2xs text-muted-foreground">{s.text}</div>
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
