import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/routes/page-header";

/**
 * The frame of a context form that is a page, not a dialog (§12.7): the page header with a way
 * back to Context, the form in a scrolling area, and a bar below it that stays in view with
 * Cancel and the main action, so neither scrolls away as the form grows.
 */
export function ContextFormPage({
  projectId,
  icon,
  title,
  meta,
  intro,
  note,
  submit,
  children,
}: {
  projectId: string;
  icon: ReactNode;
  title: string;
  meta?: string;
  intro: string;
  /** What the bar says beside the buttons. */
  note: string;
  /** The main action: it submits the form whose id is `form`. */
  submit: { form: string; label: string; busyLabel: string; disabled: boolean; busy: boolean };
  children: ReactNode;
}) {
  return (
    <>
      <PageHeader
        icon={icon}
        title={title}
        meta={meta}
        actions={
          <Button size="sm" variant="ghost" asChild>
            <Link to="/projects/$projectId/context" params={{ projectId }}>
              <ChevronLeft /> Context
            </Link>
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
          <p className="mb-6 max-w-2xl text-[13px] text-muted-foreground">{intro}</p>
          {children}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border bg-background/90 px-4 py-2.5 sm:px-6">
        <p className="mr-auto hidden text-2xs text-muted-foreground sm:block">{note}</p>
        <Button variant="outline" asChild>
          <Link to="/projects/$projectId/context" params={{ projectId }}>
            Cancel
          </Link>
        </Button>
        <Button type="submit" form={submit.form} disabled={submit.disabled}>
          {submit.busy ? submit.busyLabel : submit.label}
        </Button>
      </div>
    </>
  );
}
