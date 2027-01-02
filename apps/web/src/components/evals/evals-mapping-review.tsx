import {
  MAPPING_NONE,
  type MappingItem,
  type MappingOption,
  type ReviewMappingRequest,
} from "@codefactory/contracts";
import { Check, Undo2, X } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

type Review = Omit<ReviewMappingRequest, "itemId">;

/** A capability id in words: its area and name, or "No capability". */
export function placeName(id: string | null, options: MappingOption[]): string {
  if (!id || id === MAPPING_NONE) return "No capability";
  const o = options.find((x) => x.capabilityId === id);
  return o ? `${o.area ? `${o.area} › ` : ""}${o.name}` : id;
}

/**
 * The drafted feature-to-capability calls, one row per old feature: the drafted capability with
 * why, and Right or Wrong. Wrong asks for the right capability (or "No capability") and a note.
 */
export function MappingReview({
  items,
  options,
  busy,
  onReview,
}: {
  items: MappingItem[];
  options: MappingOption[];
  busy: boolean;
  onReview: (itemId: string, review: Review) => void;
}) {
  if (items.length === 0)
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">Nothing shown with this filter.</p>
    );
  return (
    <ul className="divide-y divide-border" data-testid="mapping-review">
      {items.map((i) => (
        <Row
          key={i.id}
          item={i}
          options={options}
          busy={busy}
          onReview={(r) => onReview(i.id, r)}
        />
      ))}
    </ul>
  );
}

function Row({
  item: i,
  options,
  busy,
  onReview,
}: {
  item: MappingItem;
  options: MappingOption[];
  busy: boolean;
  onReview: (r: Review) => void;
}) {
  const uid = useId();
  const [fixing, setFixing] = useState(false);
  const [truth, setTruth] = useState<string | null>(i.truth);
  const [note, setNote] = useState(i.note);
  const blank = { truth: null, note: "" };
  return (
    <li className={cn("px-4 py-2.5 text-xs", i.review && !fixing && "bg-muted/20")}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-2xs text-muted-foreground">
            {i.module}
            <span className="ml-1.5 font-mono">{i.id}</span>
          </p>
          <p className="leading-snug">{i.feature || i.id}</p>
          <p className="leading-snug">
            <span className="text-muted-foreground">Draft: </span>
            <span className="font-medium">{placeName(i.draft, options)}</span>
            <span className="ml-1.5 text-2xs text-muted-foreground">({i.confidence})</span>
            {i.why && <span className="text-muted-foreground">. {i.why}</span>}
          </p>
          {i.review === "wrong" && !fixing && (
            <p className="leading-snug">
              <span className="text-muted-foreground">You said: </span>
              {i.truth ? (
                <span className="font-medium">{placeName(i.truth, options)}</span>
              ) : (
                "wrong, with no capability picked, so it isn't scored"
              )}
              {i.note && <span className="text-muted-foreground">. {i.note}</span>}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {i.review && !fixing ? (
            <>
              <span
                className={cn(
                  "text-2xs font-medium",
                  i.review === "right" ? "text-status-done" : "text-status-failed",
                )}
              >
                {i.review === "right" ? "Right" : "Wrong"}
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setFixing(false);
                  onReview({ review: null, ...blank });
                }}
                title="Clear your review"
              >
                <Undo2 />
              </Button>
            </>
          ) : (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setFixing(false);
                  onReview({ review: "right", ...blank });
                }}
              >
                <Check /> Right
              </Button>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => setFixing(true)}>
                <X /> Wrong
              </Button>
            </>
          )}
        </div>
      </div>
      {fixing && (
        <div className="mt-2 grid gap-2 rounded-md border border-border bg-muted/30 p-2.5 md:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${uid}-cap`} className="block text-2xs text-muted-foreground">
              The right capability
            </label>
            <Select value={truth ?? ""} onValueChange={(v) => setTruth(v)}>
              <SelectTrigger id={`${uid}-cap`} size="sm" className="w-full">
                <SelectValue placeholder="Pick one" />
              </SelectTrigger>
              <SelectContent>
                {i.draft !== MAPPING_NONE && (
                  <SelectItem value={MAPPING_NONE}>No capability</SelectItem>
                )}
                {options
                  .filter((o) => o.capabilityId !== i.draft)
                  .map((o) => (
                    <SelectItem key={o.capabilityId} value={o.capabilityId}>
                      {placeName(o.capabilityId, options)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${uid}-note`} className="block text-2xs text-muted-foreground">
              Note (optional)
            </label>
            <Input
              id={`${uid}-note`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button size="xs" variant="ghost" onClick={() => setFixing(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              disabled={busy || !truth}
              onClick={() => {
                setFixing(false);
                onReview({ review: "wrong", truth, note: note.trim() });
              }}
            >
              Save
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
