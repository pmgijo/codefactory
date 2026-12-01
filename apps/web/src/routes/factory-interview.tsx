import { interviewCounts, interviewLine } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, MessageCircleQuestion } from "lucide-react";
import { InterviewForm } from "@/components/factory/interview-form";
import { Skeleton } from "@/components/ui/skeleton";
import { useFactoryItem } from "@/lib/factory";
import { useProject } from "@/lib/queries";
import { PageHeader } from "./page-header";

/**
 * A feature's interview (§10.1 Clarify), `/projects/:id/factory/:itemId/interview`: the analyst's
 * questions about what the issue left unsaid, answered here or on the issue. Linked from the item
 * page, its Needs you card and its inbox item.
 */
export function FactoryInterviewPage({ projectId, itemId }: { projectId: string; itemId: string }) {
  const project = useProject(projectId);
  const { data, error } = useFactoryItem(projectId, itemId);
  if (error) return <div className="p-8 text-sm text-muted-foreground">{error.message}</div>;
  if (!data || !project) return <Skeleton className="m-6 h-64 rounded-xl" />;
  const { item } = data;
  const iv = item.interview;
  const counts = iv ? interviewCounts(iv) : null;
  return (
    <>
      <PageHeader
        icon={<MessageCircleQuestion />}
        title={
          <span className="flex min-w-0 items-center gap-1.5">
            <Link
              to="/projects/$projectId/factory/$itemId"
              params={{ projectId, itemId }}
              className="flex shrink-0 items-center text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
              {item.issue ? `#${item.issue.number}` : "Item"}
            </Link>
            <span className="truncate">{item.title}</span>
          </span>
        }
        meta={
          counts && iv ? (
            <span data-testid="interview-counts">{interviewLine(counts, iv.state === "open")}</span>
          ) : null
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
          <InterviewForm item={item} projectId={projectId} />
        </div>
      </div>
    </>
  );
}
