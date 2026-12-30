import { useNavigate } from "@tanstack/react-router";
import { FlaskConical } from "lucide-react";
import { EmptyState } from "@/components/common/bits";
import { EvalsBody } from "@/components/evals/evals-body";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSnapshotData } from "@/lib/queries";
import { PageHeader } from "./page-header";

/**
 * Evals: how often Code Factory's agent steps get it right, per project. A run checks a sample of
 * saved results again against the real code and lists the wrong ones; nothing in the project
 * changes.
 */
export function EvalsPage({ projectId }: { projectId?: string }) {
  const projects = useSnapshotData((s) => s.projects, []);
  const navigate = useNavigate();
  const current = projects.find((p) => p.id === projectId) ?? projects[0];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        icon={<FlaskConical />}
        title="Evals"
        meta="How often the agents' results are right, checked again against the code"
        actions={
          projects.length > 1 && current ? (
            <Select
              value={current.id}
              onValueChange={(id) => navigate({ to: "/evals", search: { project: id } })}
            >
              <SelectTrigger size="sm" className="w-56" aria-label="Project">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {current ? (
          <EvalsBody key={current.id} projectId={current.id} />
        ) : (
          <EmptyState icon={<FlaskConical />} title="No projects yet">
            Add a project to check its results.
          </EmptyState>
        )}
      </div>
    </div>
  );
}
