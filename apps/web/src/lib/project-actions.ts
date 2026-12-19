import {
  applyProjectTiersPatch,
  type Project,
  type ProjectExecutionBackend,
  type ProjectTiersPatch,
  type SandboxNetwork,
  type Snapshot,
} from "@codefactory/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { useClient } from "./api";
import { moveWithinGroup, restoreOrder, withOrder, withPinned } from "./project-order";
import { snapshotKey } from "./queries";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A project's own defaults for new sessions (#261); see `setSessionDefaults`. */
export type ProjectSessionDefaults =
  | Pick<Project, "defaultProvider" | "defaultModel" | "defaultEffort">
  | Pick<Project, "autonomy">;

/**
 * Pin, unpin, reorder and archive projects (§13), set their defaults for new sessions, and turn
 * `CI=true` in their agent sessions on or off (§4.2). Other than archiving, changes apply to the snapshot at once and
 * are rolled back with a toast if the server rejects them; the server's event then confirms them.
 */
export function useProjectActions() {
  const client = useClient();
  const queryClient = useQueryClient();

  return useMemo(() => {
    const projects = () => queryClient.getQueryData<Snapshot>(snapshotKey)?.projects ?? [];
    const setProjects = (change: (list: Project[]) => Project[]) =>
      queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? { ...s, projects: change(s.projects) } : s,
      );

    async function optimistic(
      change: (list: Project[]) => Project[],
      save: () => Promise<unknown>,
      failure: string,
    ): Promise<boolean> {
      const before = projects();
      setProjects(change);
      try {
        await save();
        return true;
      } catch (error) {
        setProjects((list) => restoreOrder(list, before));
        toast.error(failure, { description: message(error) });
        return false;
      }
    }

    /** Change part of where a project's sessions run; the rest of its execution stays. */
    const setExecution = (
      project: Project,
      patch: { backend?: ProjectExecutionBackend; network?: SandboxNetwork; allowHosts?: string[] },
    ): Promise<boolean> => {
      const set = (execution: Project["execution"]) =>
        setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, execution } : p)));
      set({ ...project.execution, ...patch });
      return client.updateProject(project.id, { execution: patch }).then(
        () => true,
        (error: unknown) => {
          set(project.execution);
          toast.error(`Couldn't change where ${project.name}'s sessions run`, {
            description: message(error),
          });
          return false;
        },
      );
    };

    const reorder = (projectIds: string[]) =>
      optimistic(
        (list) => withOrder(list, projectIds),
        () => client.reorderProjects(projectIds),
        "Couldn't save the project order",
      );

    return {
      setPinned: (project: Project, pinned: boolean) =>
        optimistic(
          (list) => withPinned(list, project.id, pinned),
          () => client.updateProject(project.id, { pinned }),
          pinned ? `Couldn't pin ${project.name}` : `Couldn't unpin ${project.name}`,
        ),
      /**
       * The project's defaults for new sessions: provider, model and effort (set together, since
       * a model id belongs to its provider) and permissions. Null falls back to Settings.
       */
      setSessionDefaults: async (project: Project, patch: ProjectSessionDefaults) => {
        const set = (
          value: Partial<
            Pick<Project, "defaultProvider" | "defaultModel" | "defaultEffort" | "autonomy">
          >,
        ) => setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, ...value } : p)));
        set(patch);
        try {
          await client.updateProject(project.id, patch);
          return true;
        } catch (error) {
          const { defaultProvider, defaultModel, defaultEffort, autonomy } = project;
          set({ defaultProvider, defaultModel, defaultEffort, autonomy });
          toast.error(`Couldn't change ${project.name}'s session defaults`, {
            description: message(error),
          });
          return false;
        }
      },
      /** Whether CodeFactory reviews sessions' pull requests by itself in this project (§9). */
      setSessionReview: async (project: Project, sessionReview: boolean) => {
        const set = (value: boolean | undefined) =>
          setProjects((list) =>
            list.map((p) => (p.id === project.id ? { ...p, sessionReview: value } : p)),
          );
        set(sessionReview);
        try {
          await client.updateProject(project.id, { sessionReview });
          return true;
        } catch (error) {
          set(project.sessionReview);
          toast.error(`Couldn't change ${project.name}'s pull request reviews`, {
            description: message(error),
          });
          return false;
        }
      },
      setAssistantAllPrs: async (project: Project, assistantAllPrs: boolean) => {
        const set = (value: boolean | undefined) =>
          setProjects((list) =>
            list.map((p) => (p.id === project.id ? { ...p, assistantAllPrs: value } : p)),
          );
        set(assistantAllPrs);
        try {
          await client.updateProject(project.id, { assistantAllPrs });
          return true;
        } catch (error) {
          set(project.assistantAllPrs);
          toast.error(`Couldn't change ${project.name}'s Assistant PR scope`, {
            description: message(error),
          });
          return false;
        }
      },
      /**
       * The project's tiers for Assisted and Manual (§15.4, `Project.tiers`): the patch names
       * only what changes (a tier's model, null to unset it, or the switch), so the rest stay.
       */
      setTiers: async (project: Project, patch: ProjectTiersPatch) => {
        const set = (value: Project["tiers"]) =>
          setProjects((list) =>
            list.map((p) => (p.id === project.id ? { ...p, tiers: value } : p)),
          );
        set(applyProjectTiersPatch(project.tiers, patch));
        try {
          await client.updateProject(project.id, { tiers: patch });
          return true;
        } catch (error) {
          set(project.tiers);
          toast.error(`Couldn't change ${project.name}'s models per step`, {
            description: message(error),
          });
          return false;
        }
      },
      setAgentCiEnv: async (project: Project, agentCiEnv: boolean) => {
        const set = (value: boolean) =>
          setProjects((list) =>
            list.map((p) => (p.id === project.id ? { ...p, agentCiEnv: value } : p)),
          );
        set(agentCiEnv);
        try {
          await client.updateProject(project.id, { agentCiEnv });
          return true;
        } catch (error) {
          set(project.agentCiEnv);
          toast.error(`Couldn't change ${project.name}'s agent environment`, {
            description: message(error),
          });
          return false;
        }
      },
      /**
       * The files copied into the project's new worktrees (`Project.worktreeFiles`); null puts
       * back the default. Refused with a toast.
       */
      setWorktreeFiles: async (project: Project, patterns: string[] | null) => {
        const set = (value: string[] | undefined) =>
          setProjects((list) =>
            list.map((p) => {
              if (p.id !== project.id) return p;
              const { worktreeFiles: _, ...rest } = p;
              return value === undefined ? rest : { ...rest, worktreeFiles: value };
            }),
          );
        set(patterns ?? undefined);
        try {
          await client.updateProject(project.id, { worktreeFiles: patterns });
          return true;
        } catch (error) {
          set(project.worktreeFiles);
          toast.error(`Couldn't change the files copied into ${project.name}'s worktrees`, {
            description: message(error),
          });
          return false;
        }
      },
      /**
       * The extra folders the project's agents may write to under Auto and Full
       * (`Project.writableFolders`); the server's normalised list replaces the local one.
       * Refused with a toast.
       */
      setWritableFolders: async (project: Project, folders: string[]) => {
        try {
          const saved = await client.updateProject(project.id, { writableFolders: folders });
          setProjects((list) => list.map((p) => (p.id === project.id ? saved : p)));
          return true;
        } catch (error) {
          toast.error(`Couldn't change the folders ${project.name}'s agents may write to`, {
            description: message(error),
          });
          return false;
        }
      },
      /** Where the project's new agent sessions run (`Project.execution`); refused with a toast. */
      setExecutionBackend: async (project: Project, backend: ProjectExecutionBackend) =>
        setExecution(project, { backend }),
      /** A restricted sandbox network and its extra hosts (`Project.execution`). */
      setExecutionNetwork: async (
        project: Project,
        patch: { network?: SandboxNetwork; allowHosts?: string[] },
      ) => setExecution(project, patch),
      /**
       * Archive a project: it leaves the list here once the server has archived it (the
       * `project.archived` event says the same). Adding its folder again restores it.
       */
      archive: async (project: Project) => {
        try {
          await client.archiveProject(project.id);
        } catch (error) {
          toast.error(`Couldn't archive ${project.name}`, { description: message(error) });
          return false;
        }
        setProjects((list) => list.filter((p) => p.id !== project.id));
        toast.success(`${project.name} archived`, {
          description: "Add its folder again to bring it back.",
        });
        return true;
      },
      reorder,
      /** Move a project to position `to` within its group (pinned or not). */
      moveTo: async (projectId: string, to: number) => {
        const ids = moveWithinGroup(projects(), projectId, to);
        return ids ? reorder(ids) : false;
      },
    };
  }, [client, queryClient]);
}
