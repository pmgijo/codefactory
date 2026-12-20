import { SANDBOX_POOL_SIZE } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { Switch } from "@/components/ui/switch";
import { useClient } from "@/lib/api";
import { SettingRow, useSettings } from "./settings-ui";

/**
 * "Keep sandboxes ready" (`sandbox-pool.ts`): a few Docker sandboxes kept started and idle, so a
 * new session in a container skips the container's start. Its own switch, off by default.
 */
export function SandboxPoolSettings() {
  const { settings, update } = useSettings();
  const client = useClient();
  const on = settings.sandboxes.warmPool;
  const size = SANDBOX_POOL_SIZE;
  const status = useQuery({
    queryKey: ["sandbox-pool", on],
    queryFn: () => client.sandboxPool(),
    enabled: on,
    refetchInterval: on ? 10_000 : false,
  });
  const s = status.data;
  const now = !s
    ? ""
    : !s.shaped
      ? " It starts filling after the first session uses a sandbox."
      : ` Now ${s.ready} ready${s.starting ? `, ${s.starting} starting` : ""}.${s.lastError ? ` Last problem: ${s.lastError}` : ""}`;
  return (
    <SettingRow
      label="Keep sandboxes ready"
      help={
        on
          ? `Keeps ${size} idle sandboxes started, shaped like the last one a session used, so new sessions start faster. Each holds no clone, key or sign-in until a session takes it, and uses some memory while idle.${now}`
          : "Off: each sandbox starts when its session does. On: a few idle sandboxes are kept started, so new sessions in containers start faster."
      }
    >
      <Switch
        aria-label="Keep sandboxes ready"
        checked={on}
        onCheckedChange={(v) => update({ sandboxes: { warmPool: v } })}
      />
    </SettingRow>
  );
}
