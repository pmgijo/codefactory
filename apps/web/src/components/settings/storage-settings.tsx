import type { StorageCleanupResult, StoragePart, StorageStatus } from "@codefactory/contracts";
import { HardDrive, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import {
  Segmented,
  SettingRow,
  SettingsSection,
  useSettings,
} from "@/components/settings/settings-ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ago, compact, formatBytes } from "@/lib/format";
import { useStorageCleanup, useStoragePreview, useStorageStatus } from "@/lib/storage";
import { cn } from "@/lib/utils";

const PARTS: Record<StoragePart["id"], { label: string; help: string; color: string }> = {
  log: {
    label: "History log",
    help: "Every change, in order. Most of it is superseded by later records.",
    color: "bg-chart-1",
  },
  transcripts: {
    label: "Transcripts",
    help: "What each session said and did.",
    color: "bg-chart-2",
  },
  search: { label: "Search index", help: "For searching transcripts.", color: "bg-chart-3" },
  tokens: {
    label: "Access tokens",
    help: "One per agent process; those of ended sessions are deleted after a day.",
    color: "bg-chart-4",
  },
  other: { label: "Everything else", help: "Projects, sessions, settings.", color: "bg-chart-5" },
  unused: {
    label: "Unused space",
    help: "Freed by earlier deletes; compacting the file gives it back.",
    color: "bg-muted-foreground/30",
  },
};

/** Days of history to keep, for the cleanup and the daily one. */
const KEEP: { value: string; label: string }[] = [
  { value: "1", label: "1 day" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
];

function Breakdown({ status }: { status: StorageStatus }) {
  const total = status.parts.reduce((n, p) => n + p.bytes, 0) || 1;
  return (
    <div className="space-y-3 px-3.5 py-3">
      <div className="flex items-baseline gap-3">
        <span className="text-xl font-semibold tabular-nums">{formatBytes(status.bytes)}</span>
        <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
          {status.path}
        </span>
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {status.parts
          .filter((p) => p.bytes > 0)
          .map((p) => (
            <div
              key={p.id}
              className={PARTS[p.id].color}
              style={{ width: `${(p.bytes / total) * 100}%` }}
            />
          ))}
      </div>
      <ul className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
        {status.parts.map((p) => (
          <li key={p.id} className="flex items-start gap-2" title={PARTS[p.id].help}>
            <span className={cn("mt-1 size-2 shrink-0 rounded-full", PARTS[p.id].color)} />
            <span className="min-w-0 flex-1">{PARTS[p.id].label}</span>
            <span className="tabular-nums text-muted-foreground">
              {formatBytes(p.bytes)}
              {p.rows !== null && ` · ${compact(p.rows)}`}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-2xs text-muted-foreground">
        {status.sessions.total} sessions, {status.sessions.archived} archived.
        {status.oldestAt && ` History goes back ${ago(status.oldestAt)}.`}
      </p>
    </div>
  );
}

function resultText(r: StorageCleanupResult): string {
  const when = r.trigger === "auto" ? "The daily cleanup" : "The last cleanup";
  return `${when} ran ${ago(r.at)}: ${formatBytes(r.sizeBefore)} → ${formatBytes(r.sizeAfter)}, ${compact(r.events)} log records, ${compact(r.items)} transcript entries and ${compact(r.tokens)} tokens removed${r.backup ? `, backup ${r.backup}` : ""}.`;
}

/** The cleanup now: what to keep, a preview of what goes, and a confirmation. */
function CleanupNow({ status }: { status: StorageStatus }) {
  const [days, setDays] = useState("90");
  const [deleteTranscripts, setDeleteTranscripts] = useState(false);
  const [backup, setBackup] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const options = { olderThanDays: Number(days), deleteTranscripts, backup };
  const preview = useStoragePreview(options);
  const cleanup = useStorageCleanup();
  const p = preview.data;
  const noSpace = backup && p?.diskFreeBytes != null && p.diskFreeBytes < status.bytes * 1.1;
  const nothing = p !== undefined && p.events + p.items + p.tokens === 0 && p.bytes < 1024 * 1024;

  return (
    <SettingsSection
      title="Clean up now"
      description="Removes history that later records replace, so the app gets faster and the file smaller. Every session stays, with its final state and its transcript, unless you also delete the transcripts of old archived sessions. The app pauses for a few seconds while it runs."
    >
      <SettingRow label="Keep history from the last" help="Nothing newer is touched.">
        <Segmented value={days} onChange={setDays} options={KEEP} />
      </SettingRow>
      <SettingRow
        label="Also delete transcripts of old archived sessions"
        help="Sessions archived before then lose their transcript and search entries. They stay listed, with their outcome and cost."
      >
        <Switch
          aria-label="Also delete transcripts of old archived sessions"
          checked={deleteTranscripts}
          onCheckedChange={setDeleteTranscripts}
        />
      </SettingRow>
      <SettingRow
        label="Save a backup copy first"
        help={`To ${status.backupsPath}. The newest two copies are kept.`}
      >
        <Switch
          aria-label="Save a backup copy first"
          checked={backup}
          onCheckedChange={setBackup}
        />
      </SettingRow>
      <div className="flex flex-wrap items-center gap-3 px-3.5 py-3" data-testid="storage-preview">
        <div className="min-w-0 flex-1 text-xs">
          {preview.isLoading ? (
            <span className="text-muted-foreground">Working out what would go…</span>
          ) : preview.isError ? (
            <span className="text-status-failed">{preview.error.message}</span>
          ) : p ? (
            <>
              <div className="font-medium">
                {nothing ? "Nothing to clean up" : `Frees about ${formatBytes(p.bytes)}`}
              </div>
              <div className="text-2xs text-muted-foreground">
                {compact(p.events)} superseded log records, {compact(p.tokens)} access tokens
                {deleteTranscripts &&
                  `, ${p.transcripts} transcripts (${compact(p.items)} entries)`}{" "}
                from before {new Date(p.cutoff).toLocaleDateString()}.
              </div>
              {noSpace && (
                <div className="mt-1 flex items-center gap-1 text-2xs text-status-failed">
                  <TriangleAlert className="size-3" /> Not enough free disk space for the backup
                  copy.
                </div>
              )}
            </>
          ) : null}
        </div>
        <Button
          size="sm"
          variant="destructive"
          disabled={!p || nothing || noSpace || cleanup.isPending}
          onClick={() => setConfirming(true)}
        >
          {cleanup.isPending ? "Cleaning up…" : "Clean up"}
        </Button>
      </div>
      {status.lastCleanup && (
        <p className="px-3.5 py-2.5 text-2xs text-muted-foreground">
          {resultText(status.lastCleanup)}
        </p>
      )}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clean up the database?</AlertDialogTitle>
            <AlertDialogDescription>
              History from before {p ? new Date(p.cutoff).toLocaleDateString() : "then"} that later
              records replace is deleted
              {deleteTranscripts ? ", with the transcripts of sessions archived before then" : ""}.
              This can't be undone
              {backup ? " except by restoring the backup copy" : ", and no backup copy is made"}.
              The app pauses while it runs.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={cleanup.isPending}
              onClick={(event) => {
                event.preventDefault();
                cleanup.mutate(options, { onSettled: () => setConfirming(false) });
              }}
            >
              Clean up
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}

/** The daily cleanup (`settings.storage`). */
function AutoCleanup() {
  const { settings, update } = useSettings();
  const s = settings.storage;
  const keep = KEEP.some((k) => k.value === String(s.keepDays))
    ? KEEP
    : [...KEEP, { value: String(s.keepDays), label: `${s.keepDays} days` }];
  return (
    <SettingsSection
      title="Clean up automatically"
      description="Once a day, the same cleanup runs by itself when there is something to remove, without a backup copy."
    >
      <SettingRow label="Clean up daily">
        <Switch
          aria-label="Clean up daily"
          checked={s.autoCleanup}
          onCheckedChange={(autoCleanup) => update({ storage: { autoCleanup } })}
        />
      </SettingRow>
      <SettingRow label="Keep history from the last">
        <Segmented
          value={String(s.keepDays)}
          onChange={(v) => update({ storage: { keepDays: Number(v) } })}
          options={keep}
        />
      </SettingRow>
      <SettingRow
        label="Also delete transcripts of old archived sessions"
        help="Off: transcripts are kept however old."
      >
        <Switch
          aria-label="Daily cleanup also deletes transcripts of old archived sessions"
          checked={s.deleteTranscripts}
          onCheckedChange={(deleteTranscripts) => update({ storage: { deleteTranscripts } })}
        />
      </SettingRow>
    </SettingsSection>
  );
}

/**
 * Settings › Storage (`docs/storage.md`): how big the database is and what takes the space, a
 * cleanup anyone can run, and the daily one.
 */
export function StorageSettings() {
  const status = useStorageStatus();
  return (
    <div className="space-y-2">
      <SettingsSection
        title="Database"
        description="Everything CodeFactory records lives in one SQLite file on this computer. When it grows large, the app gets slower; a cleanup brings it back down."
        action={
          <Button
            size="sm"
            variant="ghost"
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
            aria-label="Measure the database again"
          >
            <RefreshCw className={cn(status.isFetching && "motion-safe:animate-spin")} />
          </Button>
        }
      >
        {status.data ? (
          <Breakdown status={status.data} />
        ) : (
          <div className="flex items-center gap-2 px-3.5 py-3 text-xs text-muted-foreground">
            <HardDrive className="size-4" />
            {status.isError ? status.error.message : "Measuring the database…"}
          </div>
        )}
      </SettingsSection>
      {status.data && <CleanupNow status={status.data} />}
      <AutoCleanup />
    </div>
  );
}
