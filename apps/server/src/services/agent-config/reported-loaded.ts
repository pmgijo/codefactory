import {
  AGENT_EVENT_PREFIX,
  type AgentSkill,
  type LoadedAgentConfig,
  type ReportedLoaded,
  SessionUpdatedEvent,
} from "@codefactory/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { events } from "../../db/schema";

/**
 * The last report of what a session's agent loaded (`session.updated { loaded }`, Claude Code's
 * `system/init`), or null when its agent reports none.
 */
export function reportedLoaded(db: Db, sessionId: string): ReportedLoaded | null {
  const row = db
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.sessionId, sessionId),
        eq(events.type, `${AGENT_EVENT_PREFIX}session.updated`),
        sql`json_extract(${events.payload}, '$.loaded') is not null`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1)
    .get();
  const parsed = SessionUpdatedEvent.safeParse(row?.payload);
  return parsed.success ? (parsed.data.loaded ?? null) : null;
}

/** A plugin skill is reported as `plugin:skill`; its file, if any, is named `skill`. */
const bareName = (name: string) => name.slice(name.lastIndexOf(":") + 1);

/**
 * What's loaded from the files found and, where the agent reported one, its report: the basis
 * of the list, the agent's plugins, and what it reported that no file here accounts for (plugin,
 * synced or built-in skills and subagents). Files stay as they are, so they still open to edit.
 */
export function mergeReported(
  files: { skills: AgentSkill[]; subagents: { name: string }[]; memory: unknown[] },
  report: ReportedLoaded | null,
): Pick<LoadedAgentConfig, "basis" | "plugins" | "reportedOnly"> {
  if (!report) {
    return { basis: "files", plugins: [], reportedOnly: { skills: [], subagents: [] } };
  }
  const skillFiles = new Set(files.skills.map((s) => s.name));
  const agentFiles = new Set(files.subagents.map((s) => s.name));
  const skills = report.skills.filter((n) => !skillFiles.has(n) && !skillFiles.has(bareName(n)));
  const subagents = report.subagents.filter(
    (n) => !agentFiles.has(n) && !agentFiles.has(bareName(n)),
  );
  const anyFiles = files.skills.length + files.subagents.length + files.memory.length > 0;
  return {
    basis: anyFiles ? "reported_and_files" : "reported",
    plugins: report.plugins,
    reportedOnly: { skills, subagents },
  };
}
