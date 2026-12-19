import {
  DEFAULT_SANDBOX_ALLOW_HOSTS,
  type Project,
  SandboxHostPattern,
  type SandboxNetwork,
} from "@codefactory/contracts";
import { useState } from "react";
import { Segmented } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useProjectActions } from "@/lib/project-actions";

/** One host per line, blank lines dropped, trimmed and lower-cased as the server keeps them. */
const hostsOf = (text: string): string[] => [
  ...new Set(
    text
      .split(/\r?\n/)
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean),
  ),
];

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Project page > Settings > Where sessions run, for a Docker project: what its sandboxes may
 * reach (`Project.execution.network`, `docs/remote-runners.md` §5.2 "Restricted network").
 * Open is the internet as before; Restricted lets out only the allow-list, through an egress
 * proxy of each sandbox's own. Applies to sessions started from now on.
 */
export function ProjectSandboxNetwork({ project }: { project: Project }) {
  const { setExecutionNetwork } = useProjectActions();
  const network: SandboxNetwork = project.execution?.network ?? "open";
  const saved = project.execution?.allowHosts ?? [];
  const [text, setText] = useState(saved.join("\n"));
  const [saving, setSaving] = useState(false);
  const hosts = hostsOf(text);
  const bad = hosts.find((h) => !SandboxHostPattern.safeParse(h).success);
  const error = bad
    ? `"${bad}" isn't a host name: use registry.example.com, or *.example.com for its subdomains`
    : hosts.length > 50
      ? "At most 50 hosts"
      : null;
  const dirty = !sameList(hosts, saved);

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="text-[13px] font-medium">Network</div>
      <div className="text-2xs leading-relaxed text-muted-foreground">
        {network === "restricted" ? (
          <>
            New containers reach only the hosts below, through a small proxy of their own; anything
            else is refused and logged. Agent sign-ins and model calls go to the agents' own hosts,
            which are on the list.
          </>
        ) : (
          <>New containers can reach the whole internet, as before.</>
        )}
      </div>
      <Segmented<SandboxNetwork>
        value={network}
        onChange={(value) => {
          if (value !== network) void setExecutionNetwork(project, { network: value });
        }}
        options={[
          { value: "open", label: "Open" },
          { value: "restricted", label: "Restricted" },
        ]}
      />
      {network === "restricted" && (
        <div className="space-y-2">
          <p className="text-2xs text-muted-foreground">
            Always allowed: {DEFAULT_SANDBOX_ALLOW_HOSTS.join(", ")}.
          </p>
          <Textarea
            aria-label={`Extra hosts ${project.name}'s containers may reach`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={Math.min(6, Math.max(2, hosts.length + 1))}
            spellCheck={false}
            className="font-mono text-xs"
            placeholder="npm.internal.example.com"
          />
          {error && <p className="text-2xs text-status-failed">{error}</p>}
          <Button
            size="sm"
            disabled={!dirty || error !== null || saving}
            onClick={() => {
              setSaving(true);
              void setExecutionNetwork(project, { allowHosts: hosts }).finally(() =>
                setSaving(false),
              );
            }}
          >
            Save hosts
          </Button>
        </div>
      )}
    </div>
  );
}
