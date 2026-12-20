import type { ProviderDown } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { Switch } from "@/components/ui/switch";
import { useClient } from "@/lib/api";
import { SettingRow, useSettings } from "./settings-ui";

const NAMES: Record<string, string> = { claude: "Claude", copilot: "GitHub Copilot" };
const nameOf = (id: string) => NAMES[id] ?? id;
const STAND_IN: Record<string, string> = { claude: "copilot", copilot: "claude" };

const WHY: Record<ProviderDown["reason"], string> = {
  key: "the gateway rejected its key",
  signin: "its sign-in failed",
  limit: "it reached a usage limit or budget",
  unreachable: "it kept failing to answer",
};

/** One line per provider that failover keeps new work away from, with the one it uses instead. */
function downLine(d: ProviderDown): string {
  const instead = STAND_IN[d.provider];
  const using = instead ? `Using ${nameOf(instead)} for new work: ` : "";
  const back = new Date(d.nextCheckAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${using}${nameOf(d.provider)} is paused because ${WHY[d.reason]}. Next check ${back}.`;
}

/**
 * "Switch provider automatically when a limit is hit" (§8.1), with provider failover for agent
 * sessions (`provider-failover.ts`): the one switch, and which provider is in use now and why.
 */
export function ProviderFailoverSetting() {
  const { settings, update } = useSettings();
  const client = useClient();
  const on = settings.providers.autoSwitchOnLimit;
  const status = useQuery({
    queryKey: ["provider-failover", on],
    queryFn: () => client.providerFailover(),
    enabled: on,
    refetchInterval: on ? 30_000 : false,
  });
  const down = status.data?.down ?? [];
  const help = on
    ? "When a provider stops working (a usage limit or gateway budget, a rejected key or sign-in, or a gateway that keeps failing), CodeFactory reloads a rejected gateway key and continues, or moves the work between Claude and GitHub Copilot and says so in the chat. Chief and Assistants move the same way on a limit. Your choice of provider stays as it is, and CodeFactory goes back to it once a check (no prompt, no tokens) finds it working again."
    : "Off: a failed turn waits for you, and sessions wait for a usage limit to reset.";
  return (
    <SettingRow
      label="Switch provider automatically when a limit is hit"
      help={down.length > 0 ? `${help} ${down.map(downLine).join(" ")}` : help}
    >
      <Switch
        aria-label="Switch provider automatically"
        checked={on}
        onCheckedChange={(v) => update({ providers: { autoSwitchOnLimit: v } })}
      />
    </SettingRow>
  );
}
