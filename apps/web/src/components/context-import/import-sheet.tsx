import type { ContextImport } from "@codefactory/contracts";
import { SectionLabel } from "@/components/common/bits";
import { CARD_STATE_LABEL } from "@/components/factory-view/stages";
import { StateMarker } from "@/components/factory-view/view-card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ago } from "@/lib/format";
import { type ImportCard, spendText, spendTitle } from "./board";
import { CheckPill } from "./import-card";
import { Findings, Pages, Row, SessionLink } from "./sheet-parts";
import { type ImportActions, NeedAction } from "./waiting-lane";

function Body({
  imp,
  card,
  actions,
}: {
  imp: ContextImport;
  card: ImportCard;
  actions: ImportActions;
}) {
  const topic = card.topic;
  const spend = card.spend && card.spend.turns > 0 ? card.spend : null;
  const pageIds = topic ? topic.pageIds : card.id === "import" ? [] : imp.pages.map((p) => p.id);
  return (
    <div className="space-y-4 px-4 pb-5">
      {card.need && (
        <div className="rounded-lg border border-status-waiting/40 bg-status-waiting/[0.05] pt-2">
          <NeedAction card={card} actions={actions} />
        </div>
      )}
      <dl className="space-y-1.5">
        <Row label="Doing">{card.activity}</Row>
        {topic && (
          <Row label="Document">
            <code className="font-mono text-2xs break-all">{topic.slug}</code>
            <span className="ml-1.5 text-2xs text-muted-foreground">
              ({topic.action === "update" ? "updates an existing document" : "new"})
            </span>
          </Row>
        )}
        {card.agent && <Row label="Agent">{card.agent}</Row>}
        {topic ? (
          <>
            <Row label="Writer">
              <SessionLink id={topic.writerSessionId} label="Open the writer's session" />
            </Row>
            <Row label="Checker">
              <SessionLink id={topic.checkerSessionId} label="Open the checker's session" />
            </Row>
          </>
        ) : (
          card.sessionId && (
            <Row label="Session">
              <SessionLink id={card.sessionId} label="Open the session" />
            </Row>
          )
        )}
        {spend && (
          <Row label="Cost">
            {spendText(spend)}
            <span className="ml-1.5 text-2xs text-muted-foreground">{spendTitle(spend)}</span>
          </Row>
        )}
        <Row label="Here since">{ago(card.since)}</Row>
      </dl>
      {card.check && (
        <section data-testid="import-sheet-check">
          <SectionLabel className="mb-1.5 flex items-center gap-2">
            Check against the source <CheckPill card={card} />
          </SectionLabel>
          <Findings check={card.check} />
        </section>
      )}
      <Pages imp={imp} ids={pageIds} />
    </div>
  );
}

/** A card's details, beside the board: what it is doing, its agents, its check and its pages. */
export function ImportSheet({
  imp,
  card,
  actions,
  onClose,
}: {
  imp: ContextImport;
  card: ImportCard | null;
  actions: ImportActions;
  onClose: () => void;
}) {
  return (
    <Sheet open={card !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="gap-0 overflow-y-auto scroll-thin data-[side=right]:w-full data-[side=right]:sm:max-w-md"
        data-testid="import-sheet"
      >
        {card && (
          <>
            <SheetHeader className="pb-3">
              <SheetTitle className="pr-6 text-[15px] leading-snug">{card.title}</SheetTitle>
              <SheetDescription className="flex items-center gap-1.5 text-2xs">
                <StateMarker state={card.state} />
                {CARD_STATE_LABEL[card.state]}
              </SheetDescription>
            </SheetHeader>
            <Body imp={imp} card={card} actions={actions} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
