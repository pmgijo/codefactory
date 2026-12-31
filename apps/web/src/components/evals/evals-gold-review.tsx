import {
  GOLD_VERDICTS,
  type GoldItem,
  type GoldVerdict,
  type ReviewGoldRequest,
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
import { VERDICT, VERDICT_TONE } from "./evals-gold-words";

type Review = Omit<ReviewGoldRequest, "itemId">;

/**
 * The drafted ground truth, item by item, grouped by capability: the rule, the agent's verdict
 * with why and where, and Right or Wrong. Wrong asks for the right verdict, and lets the person
 * fix the files or add a note.
 */
export function GoldReview({
  items,
  busy,
  onReview,
}: {
  items: GoldItem[];
  busy: boolean;
  onReview: (itemId: string, review: Review) => void;
}) {
  const groups = new Map<string, GoldItem[]>();
  for (const i of items) groups.set(i.capability, [...(groups.get(i.capability) ?? []), i]);
  return (
    <div className="divide-y divide-border" data-testid="gold-review">
      {[...groups.entries()].map(([cap, list]) => (
        <div key={cap}>
          <p className="bg-muted/30 px-4 py-1.5 text-2xs font-medium text-muted-foreground">
            {cap} · {list.filter((i) => i.review).length} of {list.length} reviewed
          </p>
          <ul className="divide-y divide-border">
            {list.map((i) => (
              <Row key={i.id} item={i} busy={busy} onReview={(r) => onReview(i.id, r)} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Row({
  item: i,
  busy,
  onReview,
}: {
  item: GoldItem;
  busy: boolean;
  onReview: (r: Review) => void;
}) {
  const uid = useId();
  const [fixing, setFixing] = useState(false);
  const [truth, setTruth] = useState<GoldVerdict | null>(i.truth);
  const [oldAt, setOldAt] = useState(i.truthOldAt ?? i.oldAt ?? "");
  const [newAt, setNewAt] = useState(i.truthNewAt ?? i.newAt ?? "");
  const [note, setNote] = useState(i.note);
  const blank = { truth: null, truthOldAt: null, truthNewAt: null, note: "" };
  return (
    <li className={cn("px-4 py-2.5 text-xs", i.review && !fixing && "bg-muted/20")}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-2xs text-muted-foreground">
            {i.feature}
            {i.ruleId && <span className="ml-1.5 font-mono">{i.ruleId}</span>}
          </p>
          <p className="leading-snug">{i.subject}</p>
          <p className="leading-snug">
            <span className="text-muted-foreground">Draft: </span>
            {i.draft ? (
              <span className={cn("font-medium", VERDICT_TONE[i.draft])}>{VERDICT[i.draft]}</span>
            ) : (
              <span className="text-muted-foreground">
                Couldn't settle it, so it's yours to say
              </span>
            )}
            {i.why && <span className="text-muted-foreground">. {i.why}</span>}
          </p>
          {(i.oldAt || i.newAt) && (
            <p className="font-mono text-2xs text-muted-foreground">
              {i.oldAt && <>Old: {i.oldAt}</>}
              {i.oldAt && i.newAt && "  ·  "}
              {i.newAt && <>New: {i.newAt}</>}
            </p>
          )}
          {i.review === "wrong" && !fixing && (
            <p className="leading-snug">
              <span className="text-muted-foreground">You said: </span>
              {i.truth ? (
                <span className={cn("font-medium", VERDICT_TONE[i.truth])}>{VERDICT[i.truth]}</span>
              ) : (
                "wrong, with no verdict picked, so it isn't scored"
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
                disabled={busy || !i.draft}
                title={
                  i.draft
                    ? "The draft is right"
                    : "Nothing drafted to call right: pick Wrong and say the verdict"
                }
                onClick={() => {
                  setFixing(false);
                  onReview({ review: "right", ...blank });
                }}
              >
                <Check /> Right
              </Button>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => setFixing(true)}>
                <X /> {i.draft ? "Wrong" : "Say the verdict"}
              </Button>
            </>
          )}
        </div>
      </div>
      {fixing && (
        <div className="mt-2 grid gap-2 rounded-md border border-border bg-muted/30 p-2.5 md:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${uid}-verdict`} className="block text-2xs text-muted-foreground">
              The right verdict
            </label>
            <Select value={truth ?? ""} onValueChange={(v) => setTruth(v as GoldVerdict)}>
              <SelectTrigger id={`${uid}-verdict`} size="sm" className="w-full">
                <SelectValue placeholder="Pick one" />
              </SelectTrigger>
              <SelectContent>
                {GOLD_VERDICTS.filter((v) => v !== i.draft).map((v) => (
                  <SelectItem key={v} value={v}>
                    {VERDICT[v]}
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
          <div className="space-y-1">
            <label htmlFor={`${uid}-old`} className="block text-2xs text-muted-foreground">
              Old app file and line
            </label>
            <Input
              id={`${uid}-old`}
              value={oldAt}
              onChange={(e) => setOldAt(e.target.value)}
              placeholder="path/File.java:120"
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={`${uid}-new`} className="block text-2xs text-muted-foreground">
              New app file and line
            </label>
            <Input
              id={`${uid}-new`}
              value={newAt}
              onChange={(e) => setNewAt(e.target.value)}
              placeholder="apps/x/src/file.ts:42"
              className="h-8 font-mono text-xs"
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
                onReview({
                  review: "wrong",
                  truth,
                  truthOldAt: oldAt.trim() || null,
                  truthNewAt: newAt.trim() || null,
                  note: note.trim(),
                });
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
