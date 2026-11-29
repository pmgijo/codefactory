import { defaultSettings, type Settings, type SettingsPatch } from "@codefactory/contracts";
import { useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { useClient } from "@/lib/api";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";

const fallback = defaultSettings();

/** Current settings plus a patch function (validated server-side by re-parsing). */
export function useSettings(): { settings: Settings; update: (patch: SettingsPatch) => void } {
  const client = useClient();
  const settings = useSnapshotData((s) => s.settings, fallback);
  const m = useMutation({
    mutationFn: (patch: SettingsPatch) => client.updateSettings(patch),
    onError: (e) => toast.error("Setting not saved", { description: e.message }),
  });
  return { settings, update: (patch) => m.mutate(patch) };
}

export function SettingsSection({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  /** A control beside the title, such as a re-check button. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mb-5 break-inside-avoid">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {description && (
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
      )}
      <div className="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {children}
      </div>
    </section>
  );
}

/** Label + help on the left, control on the right. */
export function SettingRow({
  label,
  help,
  children,
  stacked = false,
}: {
  label: string;
  help?: ReactNode;
  children: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      className={cn(
        "gap-3 px-3.5 py-2.5",
        stacked ? "space-y-2" : "flex items-center justify-between",
      )}
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {help && (
          <div className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">{help}</div>
        )}
      </div>
      <div className={cn(!stacked && "shrink-0")}>{children}</div>
    </div>
  );
}

/** Compact segmented control. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  /** `disabled` options can't be picked; `title` says why on hover. */
  options: { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex h-8 items-center rounded-lg border border-border bg-background/50 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-full rounded-md px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground",
            value === o.value && "bg-accent text-foreground shadow-xs",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
