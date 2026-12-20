import { SANDBOX_POOL_MAX } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useClient } from "@/lib/api";
import { SettingRow, useSettings } from "./settings-ui";

const SIZES = Array.from({ length: SANDBOX_POOL_MAX }, (_, i) => i + 1);

/**
 * "Keep sandboxes ready" (`sandbox-pool.ts`): a few Docker sandboxes kept started and idle, so a
 * new session in a container skips the container's start. Its own switch, off by default.
 */
export function SandboxPoolSettings() {
  const { settings, update } = useSettings();
  const client = useClient();
  const on = settings.sandboxes.warmPool;
  const size = settings.sandboxes.warmPoolSize;
  const status = useQuery({
    queryKey: ["sandbox-pool", on, size],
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
          ? `Keeps ${size} idle sandbox${size === 1 ? "" : "es"} started, shaped like the last one a session used, so new sessions start faster. Each holds no clone, key or sign-in until a session takes it, and uses some memory while idle.${now}`
          : "Off: each sandbox starts when its session does. On: a few idle sandboxes are kept started, so new sessions in containers start faster."
      }
    >
      <div className="flex items-center gap-2">
        {on && (
          <Select
            value={String(size)}
            onValueChange={(v) => update({ sandboxes: { warmPoolSize: Number(v) } })}
          >
            <SelectTrigger size="sm" className="w-20" aria-label="Sandboxes to keep ready">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SIZES.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Switch
          aria-label="Keep sandboxes ready"
          checked={on}
          onCheckedChange={(v) => update({ sandboxes: { warmPool: v } })}
        />
      </div>
    </SettingRow>
  );
}
