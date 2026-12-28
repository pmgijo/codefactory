import type { StudioAppProfile, StudioCodebase } from "@codefactory/contracts";
import { Check, ChevronRight, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/** One capability of the current-state map, with the business area it sits in. */
export type BuiltCapability = StudioCodebase["asIs"][number]["capabilities"][number] & {
  domain: string;
};

/** A unit's name as people read it: the folder, or "Whole repository" for the root. */
export const unitName = (module: string) => (module === "." ? "Whole repository" : module);

/** What kind of part a unit is, from where it sits. */
export function unitKind(module: string): string {
  if (module === ".") return "Repository";
  const top = module.split("/")[0]?.toLowerCase() ?? "";
  if (["apps", "app", "services", "service", "web", "api"].includes(top)) return "App";
  if (["packages", "libs", "lib", "shared", "common", "modules"].includes(top)) return "Package";
  return "Module";
}

/** Packages every part leans on (contracts, types, config), which say nothing about a capability. */
const SHARED = /(^|\/)(contracts?|shared|common|ui|config|types?|utils?|core|lib)$/i;
const isShared = (module: string) => unitKind(module) !== "App" && SHARED.test(module);

/**
 * The parts that really do a capability: shared packages are left out, even when they are all
 * that was found.
 */
export const ownParts = (units: string[]) => units.filter((u) => !isShared(u));

/** A tile's parts: at most two are named, then how many more. */
export function mainParts(units: string[]): string[] {
  const list = ownParts(units);
  return list.length > 2 ? [...list.slice(0, 2), `+${list.length - 2}`] : list;
}

/** The units a unit uses, matched by folder name, and the units that use it. */
export function links(profiles: StudioAppProfile[], p: StudioAppProfile) {
  const base = (m: string) => m.split("/").pop()?.toLowerCase() ?? m;
  const matches = (dep: string, m: string) => {
    const d = dep.toLowerCase().replace(/^@[^/]+\//, "");
    return d === m.toLowerCase() || base(d) === base(m);
  };
  const uses = p.dependsOn.map(
    (dep) => profiles.find((o) => o.module !== p.module && matches(dep, o.module))?.module ?? dep,
  );
  const usedBy = profiles
    .filter((o) => o.module !== p.module && o.dependsOn.some((dep) => matches(dep, p.module)))
    .map((o) => o.module);
  return { uses: [...new Set(uses)], usedBy };
}

const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(.+)$/i;

/** An endpoint split into its HTTP method and path, when it has one. */
export function splitEndpoint(name: string): { method: string | null; path: string } {
  const m = METHOD.exec(name.trim());
  return m
    ? { method: m[1]?.toUpperCase() ?? null, path: m[2] ?? name }
    : { method: null, path: name };
}

const METHOD_COLOR: Record<string, string> = {
  GET: "var(--st-done)",
  POST: "var(--st-factory)",
  PUT: "var(--st-partial)",
  PATCH: "var(--st-partial)",
  DELETE: "var(--status-failed)",
};

export function MethodBadge({ method }: { method: string | null }) {
  return (
    <span
      className="inline-flex w-12 shrink-0 justify-center rounded-[4px] border px-1 py-px font-mono text-2xs font-semibold"
      style={{
        color: method ? (METHOD_COLOR[method] ?? "var(--st-soft)") : "var(--st-faint)",
        borderColor: "var(--st-line)",
      }}
    >
      {method ?? "·"}
    </span>
  );
}

/** A file:line reference, in monospace, with a button that copies it. */
export function CodeRef({ at }: { at: string }) {
  const [copied, setCopied] = useState(false);
  if (!at) return null;
  return (
    <button
      type="button"
      title="Copy the file and line"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(at).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          },
          () => toast.error("Couldn't copy"),
        );
      }}
      className="group -ml-1 inline-flex max-w-full items-center gap-1 rounded-[4px] px-1 font-mono text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <span className="truncate">{at}</span>
      {copied ? (
        <Check className="size-3 shrink-0 text-status-done" />
      ) : (
        <Copy className="size-3 shrink-0 opacity-0 group-hover:opacity-100" />
      )}
    </button>
  );
}

/** A unit as a small chip, which opens that unit when it can. */
export function UnitChip({
  module,
  onOpen,
}: {
  module: string;
  onOpen?: (module: string) => void;
}) {
  const cls = "inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-2xs";
  const style = {
    borderColor: "var(--st-line)",
    background: "var(--st-chip)",
    color: "var(--st-soft)",
  };
  if (!onOpen) {
    return (
      <span className={cls} style={style}>
        <span className="truncate">{unitName(module)}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(module)}
      className={cn(cls, "hover:brightness-110")}
      style={style}
    >
      <span className="truncate">{unitName(module)}</span>
    </button>
  );
}

/** A plain chip, for data entities and business words. */
export function Chip({ children }: { children: ReactNode }) {
  return (
    <span
      className="inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-2xs"
      style={{ borderColor: "var(--st-line)", color: "var(--st-soft)" }}
    >
      {children}
    </span>
  );
}

/** A section of a detail panel that folds, with its count and a line for when it's empty. */
export function Section({
  title,
  count,
  empty,
  defaultOpen = true,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen && count > 0);
  return (
    <section className="border-t border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 py-2.5 text-left text-xs font-medium hover:text-foreground"
      >
        <ChevronRight
          className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")}
        />
        {title}
        <span className="font-normal tabular-nums normal-case">{count}</span>
      </button>
      {open && (
        <div className="pb-3 pl-5">
          {count > 0 ? children : <p className="text-2xs text-muted-foreground">{empty}</p>}
        </div>
      )}
    </section>
  );
}
