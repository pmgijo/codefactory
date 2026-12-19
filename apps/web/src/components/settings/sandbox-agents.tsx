import type { SandboxAgentsSetupResponse } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useClient } from "@/lib/api";
import { SettingRow, useSettings } from "./settings-ui";

const AGENTS_KEY = ["sandbox-agents"] as const;

/**
 * Agents in sandboxes (`docs/remote-runners.md` §14, "Through a gateway"): Claude Code in
 * containers through the model gateway found on this machine, behind its own switch. Set up is the
 * one step: install Claude Code for sandboxes and check the gateway from a container.
 */
export function SandboxAgentsSettings() {
  const { settings, update } = useSettings();
  const client = useClient();
  const queryClient = useQueryClient();
  const on = settings.sandboxes.agents;
  const status = useQuery({
    queryKey: [...AGENTS_KEY, on],
    queryFn: () => client.sandboxAgents(),
  });
  const [result, setResult] = useState<SandboxAgentsSetupResponse | null>(null);
  const setup = useMutation({
    mutationFn: () => client.setupSandboxAgents(),
    onSuccess: (res) => {
      setResult(res);
      void queryClient.invalidateQueries({ queryKey: AGENTS_KEY });
    },
    onError: (e: Error) => toast.error("Setup didn't run", { description: e.message }),
  });
  const s = status.data;
  const found = s?.endpoint
    ? `Uses ${s.endpoint}${s.model ? ` (${s.model})` : ""}, found in ${s.source === "codefactory" ? "CodeFactory's model gateway settings" : "Claude Code's settings on this machine"}. Restricted sandboxes are allowed ${s.hosts.join(", ")}. Budgets stay with the gateway.`
    : (s?.problem ?? "Looking for a model gateway on this machine…");
  return (
    <SettingRow
      label="Agents in sandboxes"
      help={
        on
          ? `${found}${s?.endpoint && s.problem ? ` ${s.problem}.` : ""}`
          : "Off: only agents that need no sign-in run in containers. On: Claude Code runs in containers through your company's model gateway, found on this machine; each session gets the gateway key when it starts, never in the image."
      }
    >
      <div className="flex max-w-md flex-col items-end gap-2">
        <div className="flex items-center gap-2">
          {on && (
            <Button
              size="xs"
              variant="outline"
              disabled={setup.isPending || !s?.endpoint}
              onClick={() => setup.mutate()}
            >
              {setup.isPending && <Loader2 className="animate-spin" />}
              {s?.installed ? "Set up again" : "Set up"}
            </Button>
          )}
          <Switch
            aria-label="Agents in sandboxes"
            checked={on}
            onCheckedChange={(v) => update({ sandboxes: { agents: v } })}
          />
        </div>
        {result && (
          <ul className="w-full space-y-1 text-3xs" data-testid="sandbox-agents-setup">
            {result.steps.map((step) => (
              <li key={step.name} className="flex gap-1.5">
                {step.ok ? (
                  <CheckCircle2
                    className="mt-px size-3 shrink-0 text-status-done"
                    aria-label="Passed"
                  />
                ) : (
                  <XCircle className="mt-px size-3 shrink-0 text-destructive" aria-label="Failed" />
                )}
                <span>
                  <span className="font-medium">{step.name}:</span> {step.detail}
                  {step.fix && <span className="block text-muted-foreground">{step.fix}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SettingRow>
  );
}
