import { useWide } from "@/components/factory-view/hooks";
import { Stage } from "@/components/factory-view/pipeline-board";
import { cn } from "@/lib/utils";
import { IMPORT_STAGES, type ImportBoard, type ImportCard } from "./board";
import { ImportCardButton } from "./import-card";
import { type ImportActions, WaitingOnYou } from "./waiting-lane";

/**
 * The import view's board (§12.7): the lane of what waits on a person, then the stages as
 * columns, Collect → Plan → Write → Check → To review, with every topic as a card on the stage
 * it is in. Columns sit side by side on wide screens and stack below.
 */
export function ImportBoardView({
  board,
  now,
  onOpen,
  actions,
}: {
  board: ImportBoard;
  now: number;
  onOpen: (card: ImportCard) => void;
  actions: ImportActions;
}) {
  const wide = useWide();
  return (
    <div className={cn("flex min-h-0 flex-col gap-3", wide && "flex-1")}>
      <WaitingOnYou
        cards={board.needsYou}
        now={now}
        wide={wide}
        onOpen={onOpen}
        actions={actions}
      />
      <div
        // Five columns that never squeeze a card below a readable width: past that the board
        // scrolls sideways instead.
        className={cn(
          wide
            ? "grid min-h-[18rem] flex-1 grid-cols-[repeat(5,minmax(10rem,1fr))] gap-2 overflow-x-auto scroll-thin"
            : "flex flex-col gap-2",
        )}
        data-testid="import-pipeline"
      >
        {IMPORT_STAGES.map((stage, i) => {
          const cards = board.stages[stage.id];
          return (
            <Stage
              key={stage.id}
              label={stage.label}
              hint={stage.hint}
              count={cards.length}
              wide={wide}
              last={i === IMPORT_STAGES.length - 1}
              testId="import-stage"
            >
              {cards.length === 0 ? (
                <p className="px-1 py-2 text-2xs text-muted-foreground/70">Nothing here</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {cards.map((card) => (
                    <li key={card.id}>
                      <ImportCardButton card={card} now={now} onOpen={onOpen} />
                    </li>
                  ))}
                </ul>
              )}
            </Stage>
          );
        })}
      </div>
    </div>
  );
}
