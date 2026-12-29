import { MAX_ATTACHMENT_LIMIT_MB, type Role } from "@codefactory/contracts";
import { Loader2, RotateCw } from "lucide-react";
import { ProviderMark } from "@/components/common/bits";
import { NumberField } from "@/components/common/number-field";
import { PickerFooterChoice } from "@/components/composer/model-picker/footer";
import { providerAvailability } from "@/components/composer/model-picker/logic";
import { ModelPicker } from "@/components/composer/model-picker/model-picker";
import { KillSwitchButton } from "@/components/factory/kill-switch";
import { AUTONOMY } from "@/components/thread/autonomy";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useRecheckSetup, useSetupStatus, useSnapshotData } from "@/lib/queries";
import { useStudioEnabled } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { type ThemePreference, useThemeStore } from "@/stores/theme";
import { AgentEnvironmentSettings } from "./agent-environment";
import { CustomModelSettings } from "./custom-models";
import { GatewaySettings } from "./gateway";
import { ModelVisibilitySettings } from "./model-visibility";
import { ProviderFailoverSetting } from "./provider-failover";
import { ProviderHistorySettings } from "./provider-history";
import { useRecheckOnReturn } from "./recheck-on-return";
import { RunnerRestart } from "./runner-restart";
import { SandboxNetworkSettings } from "./sandbox-network";
import { SessionReviewSettings } from "./session-review-settings";
import { Segmented, SettingRow, SettingsSection, useSettings } from "./settings-ui";
import { StudioModelSettings } from "./studio-models";
import { TokenSaverSettingsSection } from "./token-saver";
import { UpdateModeSetting } from "./update-mode";
import { WorktreeFilesSettings } from "./worktree-files";
import { WritableFoldersSettings } from "./writable-folders";

export function GeneralSettings() {
  const { settings, update } = useSettings();
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);
  return (
    <>
      <SettingsSection title="Appearance">
        <SettingRow label="Theme" help="Dark is the default; light mirrors it.">
          <Segmented<ThemePreference>
            value={preference}
            onChange={(v) => {
              setPreference(v);
              update({ appearance: { theme: v } });
            }}
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "System" },
            ]}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection
        title="Follow-up prompts"
        description="Suggested next prompts appear as chips when a turn completes."
      >
        <SettingRow label="Show follow-up chips">
          <Switch
            checked={settings.followups.enabled}
            onCheckedChange={(v) => update({ followups: { enabled: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Send on click"
          help="Off: a click fills the composer so you can edit first."
        >
          <Switch
            checked={settings.followups.sendOnClick}
            onCheckedChange={(v) => update({ followups: { sendOnClick: v } })}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection
        title="Agent sessions"
        description="What CodeFactory does by itself to keep agent sessions going."
      >
        <SettingRow
          label="Pass on pull request feedback"
          help="In sessions you start, tells the agent when its pull request's checks fail, a reviewer requests changes or it has merge conflicts. Once per commit, up to three times per pull request. The Assistant follows up on work it started."
        >
          <Switch
            checked={settings.sessions.prFeedback}
            onCheckedChange={(v) => update({ sessions: { prFeedback: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Retry after passing failures"
          help="When a turn fails because the API was overloaded or the connection dropped, continue after 20 s, 90 s and 5 min; after a usage limit, continue once it resets. Applies to every agent session."
        >
          <Switch
            checked={settings.sessions.autoRetry}
            onCheckedChange={(v) => update({ sessions: { autoRetry: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Stop when a check fails the same way twice"
          help="With Keep going until checks pass, ends the rounds early when the checks fail the same way two rounds in a row, instead of using the rounds left. You get what failed and what the agent last tried."
        >
          <Switch
            checked={settings.sessions.stopOnRepeatedFailure}
            onCheckedChange={(v) => update({ sessions: { stopOnRepeatedFailure: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Faster merges and overlap warnings"
          help="When a pull request merges, a session that's working and has edited one of its files is told in its current turn, so it can check for conflicts before it pushes. The factory also reads its pull requests from GitHub a few at a time."
        >
          <Switch
            checked={settings.sessions.mergeOverlap}
            onCheckedChange={(v) => update({ sessions: { mergeOverlap: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Archive when the pull request merges"
          help="Archives a session once its pull request is merged, after any turn it's in. Uncommitted changes keep its worktree, and the branch and transcript stay. Unarchive it to carry on; it won't be archived again for that pull request."
        >
          <Switch
            checked={settings.sessions.archiveOnMerge}
            onCheckedChange={(v) => update({ sessions: { archiveOnMerge: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Attachment size limit"
          help={`Largest file or image you can attach to a message, in MB (up to ${MAX_ATTACHMENT_LIMIT_MB}). Files are stored for the agent to open with its tools; a bigger limit doesn't give the model a bigger context.`}
        >
          <NumberField
            min={1}
            max={MAX_ATTACHMENT_LIMIT_MB}
            aria-label="Attachment size limit in MB"
            value={settings.attachments.maxFileMb}
            onChange={(maxFileMb) => update({ attachments: { maxFileMb } })}
            wrapperClassName="w-24"
            className="h-8 text-xs"
          />
        </SettingRow>
      </SettingsSection>
      <TokenSaverSettingsSection />
      <AgentEnvironmentSettings />
      <WorktreeFilesSettings />
      <WritableFoldersSettings />
      <SessionReviewSettings />
      <RunnerRestart />
      <SettingsSection title="Background work">
        <SettingRow
          label="Automations"
          help="Master switch. Each automation is still off until you enable it."
        >
          <Switch
            checked={settings.automations.enabled}
            onCheckedChange={(v) => update({ automations: { enabled: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Tidy the inbox"
          help="Closes a Should I take this on? question once its issue is closed on GitHub, and lets each project's Assistant resolve stale triage questions and informational messages, with its reason. Resolved items stay in the inbox history."
        >
          <Switch
            checked={settings.automations.tidyInbox}
            onCheckedChange={(v) => update({ automations: { tidyInbox: v } })}
          />
        </SettingRow>
        <SettingRow
          label="Docker sandboxes"
          help={
            settings.sandboxes.enabled
              ? "On: projects set to Docker start each new agent session in a container."
              : "Off: every new session runs on this machine, whatever its project says. Sessions already in containers stay there until archived."
          }
        >
          <Switch
            aria-label="Docker sandboxes"
            checked={settings.sandboxes.enabled}
            onCheckedChange={(v) => update({ sandboxes: { enabled: v } })}
          />
        </SettingRow>
        {settings.sandboxes.enabled && <SandboxNetworkSettings />}
        <SettingRow
          label="Global factory kill switch"
          help={
            settings.factory.killSwitch
              ? "On: no project's factory loop runs."
              : "Stops every project's factory loop and all factory sessions at once."
          }
        >
          <KillSwitchButton scope="global" on={settings.factory.killSwitch} size="xs" />
        </SettingRow>
        <UpdateModeSetting />
      </SettingsSection>
      <SettingsSection
        title="Worktrees"
        description="Archiving a session removes its worktree unless it has uncommitted changes. Branches and checkpoints are kept, and a cleaned-up worktree is recreated when you message the session again."
      >
        <SettingRow
          label="Clean up inactive worktrees"
          help="Skips sessions with an open pull request and worktrees with uncommitted changes."
        >
          <Switch
            checked={settings.worktrees.cleanup}
            onCheckedChange={(v) => update({ worktrees: { cleanup: v } })}
          />
        </SettingRow>
        <SettingRow label="Inactive for" help="Days without activity before cleanup.">
          <div className="flex items-baseline gap-2 text-xs text-muted-foreground">
            <NumberField
              min={1}
              max={365}
              aria-label="Days before cleanup"
              disabled={!settings.worktrees.cleanup}
              value={settings.worktrees.afterDays}
              onChange={(afterDays) => update({ worktrees: { afterDays } })}
              wrapperClassName="w-20"
              className="h-8 text-xs"
            />
            days
          </div>
        </SettingRow>
        <SettingRow
          label="Low disk space"
          help="Home proposes cleaning up finished worktrees when free space drops under either amount. 0 turns one off."
        >
          <div className="flex flex-wrap items-baseline gap-2 text-xs text-muted-foreground">
            <NumberField
              min={0}
              max={10_000}
              aria-label="Low disk space in GB"
              value={settings.worktrees.lowDiskFreeGb}
              onChange={(lowDiskFreeGb) => update({ worktrees: { lowDiskFreeGb } })}
              wrapperClassName="w-20"
              className="h-8 text-xs"
            />
            GB or
            <NumberField
              min={0}
              max={90}
              aria-label="Low disk space in percent"
              value={settings.worktrees.lowDiskFreePercent}
              onChange={(lowDiskFreePercent) => update({ worktrees: { lowDiskFreePercent } })}
              wrapperClassName="w-16"
              className="h-8 text-xs"
            />
            % free
          </div>
        </SettingRow>
      </SettingsSection>
    </>
  );
}

const roles: { role: Role; label: string; help: string }[] = [
  { role: "orchestrator", label: "Chief", help: "Your front door across projects." },
  { role: "pm", label: "Assistants", help: "Triage, planning and follow-up per project." },
  { role: "agent", label: "Agent sessions", help: "Default for new coding sessions." },
];

export function ProviderSettings() {
  const { settings, update } = useSettings();
  const providers = useSnapshotData((s) => s.runner.providers, []);
  // The same checks as the setup checklist, so the two screens never disagree.
  const checks = useSetupStatus({ staleTime: 60_000 }).data?.checks;
  // Detection runs again on request, and when the person comes back from signing in elsewhere.
  const recheck = useRecheckSetup();
  useRecheckOnReturn(() => recheck.mutate(), recheck.isPending);
  const studio = useStudioEnabled();
  return (
    <>
      <SettingsSection
        title="Installed providers"
        description="Detected on this machine and reused with their own logins."
        action={
          <Button
            variant="outline"
            size="xs"
            disabled={recheck.isPending}
            onClick={() => recheck.mutate()}
            title={recheck.isError ? `Last check failed: ${recheck.error.message}` : undefined}
          >
            {recheck.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <RotateCw aria-hidden />
            )}
            {recheck.isPending ? "Checking…" : "Check again"}
          </Button>
        }
      >
        {providers.map((p) => {
          const availability = providerAvailability(p.id, checks);
          return (
            <SettingRow
              key={p.id}
              label={p.displayName}
              help={
                availability.ready
                  ? `${p.models.length} models · ${Object.entries(p.capabilities).filter(([, v]) => v).length} capabilities`
                  : (availability.detail ?? undefined)
              }
            >
              <div className="flex items-center gap-2">
                <ProviderMark provider={p.id} className="size-5" />
                {p.capabilities.computerUse && (
                  <span
                    className="rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground"
                    title="The agent can click, select and upload in the session's browser."
                  >
                    Computer use
                  </span>
                )}
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-2xs",
                    availability.ready
                      ? "bg-status-done/12 text-status-done"
                      : "bg-status-waiting/12 text-status-waiting",
                  )}
                >
                  {availability.ready ? "Ready" : availability.reason}
                </span>
              </div>
            </SettingRow>
          );
        })}
      </SettingsSection>
      <SettingsSection
        title="Defaults per role"
        description="Each role can run on any provider. Changing the provider of Chief or of the Assistants starts a fresh conversation for them on their next message."
      >
        {roles.map(({ role, label, help }) => {
          const current = settings.providers[role];
          const auto = current.provider === "auto";
          return (
            <SettingRow key={role} label={label} help={help}>
              <div className="rounded-lg border border-border px-1 py-0.5">
                <ModelPicker
                  providers={providers}
                  align="end"
                  placeholder="Auto"
                  value={
                    auto
                      ? null
                      : { provider: current.provider, model: current.model, effort: current.effort }
                  }
                  onChange={(next) => update({ providers: { [role]: next } })}
                  footer={(close) => (
                    <PickerFooterChoice
                      active={auto}
                      onClick={() => {
                        update({
                          providers: { [role]: { provider: "auto", model: null, effort: null } },
                        });
                        close();
                      }}
                    >
                      Auto: the first ready provider and its default model
                    </PickerFooterChoice>
                  )}
                />
              </div>
            </SettingRow>
          );
        })}
        <ProviderFailoverSetting />
      </SettingsSection>
      <UtilitySettings />
      {studio && <StudioModelSettings />}
      <GatewaySettings />
      <ModelVisibilitySettings />
      <CustomModelSettings />
      <ProviderHistorySettings />
    </>
  );
}

export function AutonomySettings() {
  const { settings, update } = useSettings();
  return (
    <SettingsSection
      title="Default permissions"
      description="From Read-only to Full, mapped onto each provider's native enforcement. Override per project, per session and per automation."
    >
      <div className="grid gap-2 p-3">
        {(Object.keys(AUTONOMY) as (keyof typeof AUTONOMY)[]).map((level) => {
          const a = AUTONOMY[level];
          const active = settings.autonomy.default === level;
          return (
            <button
              key={level}
              type="button"
              onClick={() => update({ autonomy: { default: level } })}
              className={cn(
                "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                active ? "border-primary/50 bg-primary/[0.06]" : "border-border hover:bg-accent/40",
              )}
            >
              <a.icon className={cn("mt-0.5 size-4", a.tone)} />
              <span>
                <span className="block text-[13.5px] font-medium">
                  {a.label}
                  {level === "auto" && (
                    <span className="ml-2 text-2xs font-normal text-muted-foreground">
                      recommended
                    </span>
                  )}
                </span>
                <span className="block text-2xs text-muted-foreground">{a.description}</span>
              </span>
            </button>
          );
        })}
      </div>
      <SettingRow
        label="Risky actions"
        help="Writes outside the worktree, force pushes, deleting branches, global installs, unlisted network hosts and secrets access always go to the Inbox in Auto."
      >
        <span className="text-2xs text-muted-foreground">Always ask</span>
      </SettingRow>
    </SettingsSection>
  );
}

function UtilitySettings() {
  const { settings, update } = useSettings();
  const providers = useSnapshotData((s) => s.runner.providers, []);
  const jobs = [
    ["followups", "Follow-up suggestions", "When the agent didn't suggest any itself."],
    ["sessionTitles", "Session titles", "Short titles from the first message."],
    ["noticeSummaries", "Notice summaries", "One-line summaries in Assistant wake-ups."],
    [
      "handoffSummaries",
      "Handoff summaries",
      "What a session did, in the brief of a handoff. Off: its last reply.",
    ],
  ] as const;
  const utilityAuto = settings.utilityModel.provider === "auto";
  return (
    <SettingsSection
      title="Utility model"
      description="One small, cheap model for side jobs. Runs through an installed provider, no extra API key. It also writes read-aloud TL;DRs, chosen in Voice."
    >
      <SettingRow label="Model">
        <div className="rounded-lg border border-border px-1 py-0.5">
          <ModelPicker
            providers={providers}
            align="end"
            effort={false}
            placeholder="Auto (smallest available)"
            value={
              utilityAuto
                ? null
                : {
                    provider: settings.utilityModel.provider,
                    model: settings.utilityModel.model,
                    effort: null,
                  }
            }
            onChange={(next) =>
              update({ utilityModel: { provider: next.provider, model: next.model } })
            }
            footer={(close) => (
              <PickerFooterChoice
                active={utilityAuto}
                onClick={() => {
                  update({ utilityModel: { provider: "auto", model: null } });
                  close();
                }}
              >
                Auto: the smallest available model
              </PickerFooterChoice>
            )}
          />
        </div>
      </SettingRow>
      {jobs.map(([key, label, help]) => (
        <SettingRow key={key} label={label} help={help}>
          <Switch
            checked={settings.utilityModel.jobs[key]}
            onCheckedChange={(v) => update({ utilityModel: { jobs: { [key]: v } } })}
          />
        </SettingRow>
      ))}
    </SettingsSection>
  );
}
