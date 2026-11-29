import type { SelfvoiceStatus } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { useClient } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

export const SELFVOICE_KEY = ["voice", "local"] as const;

/** Selfvoice status (§11.3): ready, or why this machine can't run it. */
export function useSelfvoice(enabled = true) {
  const client = useClient();
  return useQuery({
    queryKey: SELFVOICE_KEY,
    queryFn: () => client.voice.selfvoiceStatus(),
    enabled,
    retry: false,
  });
}

/** One line describing where Selfvoice stands, e.g. `Ready · English · 32.2 MB, built in`. */
export function selfvoiceStatusText(status: SelfvoiceStatus): string {
  if (!status.supported) return status.unsupportedReason ?? "Not available on this machine";
  return `Ready · ${status.language} · ${formatBytes(status.modelBytes)}, built in`;
}

/** The status line for Selfvoice, in Settings and in first-run setup. */
export function SelfvoiceStatusLine({ status }: { status: SelfvoiceStatus | undefined }) {
  if (!status) {
    return <div className="text-2xs text-muted-foreground">Checking Selfvoice…</div>;
  }
  return (
    <div
      className={cn(
        "truncate text-2xs",
        status.supported ? "text-status-done" : "text-status-failed/90",
      )}
      title={selfvoiceStatusText(status)}
      data-testid="selfvoice-status"
    >
      {selfvoiceStatusText(status)}
    </div>
  );
}
