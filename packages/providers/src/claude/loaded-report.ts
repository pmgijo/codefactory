import type { ReportedLoaded } from "@codefactory/contracts";

type Raw = Record<string, unknown>;

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v !== "") : [];

/**
 * What a Claude session reported loading in its `system/init` message: its skills, its subagents
 * (`agents`) and its plugins, for What's loaded (§12.4). Null when the message reports none of
 * them (an older CLI), so the panel falls back to the files it finds.
 */
export function reportedLoaded(msg: Raw): ReportedLoaded | null {
  const hasAny =
    Array.isArray(msg.skills) || Array.isArray(msg.agents) || Array.isArray(msg.plugins);
  if (!hasAny) return null;
  const plugins = Array.isArray(msg.plugins)
    ? msg.plugins.flatMap((p) => {
        const r = p as Raw;
        return typeof r?.name === "string" && r.name !== ""
          ? [{ name: r.name, path: typeof r.path === "string" ? r.path : "" }]
          : [];
      })
    : [];
  return { skills: names(msg.skills), subagents: names(msg.agents), plugins };
}
