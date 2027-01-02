import { GOLD_FEATURES, GOLD_RULES_PER_FEATURE, type GoldCandidate } from "@codefactory/contracts";
import { Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BUILT } from "./evals-gold-words";

/** The most capabilities one ground truth spreads over. */
const MAX = 6;

/**
 * Picking the capabilities a ground truth is drafted for: the suggested mix (mostly built, in
 * between, mostly missing) ticked to start with, every capability with old features listed to
 * change it.
 */
export function GoldPicker({
  candidates,
  busy,
  onDraft,
  onCancel,
}: {
  candidates: GoldCandidate[];
  busy: boolean;
  onDraft: (ids: string[]) => void;
  onCancel?: () => void;
}) {
  const [picked, setPicked] = useState(
    () => new Set(candidates.filter((c) => c.suggested).map((c) => c.capabilityId)),
  );
  const [find, setFind] = useState("");
  const q = find.trim().toLowerCase();
  const shown = candidates.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.area.toLowerCase().includes(q),
  );
  const chosen = candidates.filter((c) => picked.has(c.capabilityId));
  const features = Math.min(
    GOLD_FEATURES,
    chosen.reduce((n, c) => n + c.features, 0),
  );
  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX) next.add(id);
      return next;
    });
  if (candidates.length === 0)
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        No capability has old features placed on it yet. Place the old app's features on the Gap
        analysis page first.
      </p>
    );
  return (
    <div className="space-y-3 px-4 py-3" data-testid="gold-picker">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Pick 2 or 3 capabilities: one mostly built in the new app, one mostly missing and one in
        between give the fairest score. The suggested mix is ticked. An agent drafts a verdict for
        each rule of about {GOLD_FEATURES} of their features, up to {GOLD_RULES_PER_FEATURE} rules
        each, with the old and new file for each, and you then mark each draft right or wrong.
      </p>
      <Input
        value={find}
        onChange={(e) => setFind(e.target.value)}
        placeholder="Find a capability"
        className="h-8 max-w-xs text-xs"
        aria-label="Find a capability"
      />
      <div className="max-h-80 overflow-y-auto rounded-md border border-border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted/80 backdrop-blur">
            <tr className="text-left text-2xs text-muted-foreground">
              <th className="w-8 py-1.5 pl-3 font-normal" />
              <th className="py-1.5 font-normal">Capability</th>
              <th className="py-1.5 font-normal">In the new app</th>
              <th className="py-1.5 font-normal">Old features</th>
              <th className="py-1.5 pr-3 font-normal">Rules</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {shown.map((c) => (
              <tr
                key={c.capabilityId}
                className={cn(
                  "cursor-pointer hover:bg-muted/40",
                  picked.has(c.capabilityId) && "bg-primary/5",
                )}
                onClick={() => toggle(c.capabilityId)}
              >
                <td className="py-1.5 pl-3">
                  <input
                    type="checkbox"
                    checked={picked.has(c.capabilityId)}
                    onChange={() => toggle(c.capabilityId)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Pick ${c.name}`}
                  />
                </td>
                <td className="py-1.5">
                  {c.name}
                  {c.area && (
                    <span className="ml-1.5 text-2xs text-muted-foreground">{c.area}</span>
                  )}
                  {c.suggested && <span className="ml-1.5 text-2xs text-primary">Suggested</span>}
                </td>
                <td className="py-1.5 text-muted-foreground">{BUILT[c.built]}</td>
                <td className="py-1.5">{c.features}</td>
                <td className="py-1.5 pr-3">{c.rules}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-2xs text-muted-foreground">
          {chosen.length === 0
            ? "Pick at least one capability."
            : `${chosen.length} picked: about ${features} feature${features === 1 ? "" : "s"} to draft${picked.size >= MAX ? ` (at most ${MAX} capabilities)` : ""}.`}
        </p>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Keep the current one
          </Button>
        )}
        <Button
          size="sm"
          disabled={busy || chosen.length === 0}
          onClick={() => onDraft([...picked])}
          data-testid="gold-draft"
        >
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
          Draft the ground truth
        </Button>
      </div>
    </div>
  );
}
