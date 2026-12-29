import { z } from "zod";
import { AutonomyLevel, ProviderId, QuietHours, ReasoningEffort } from "./common";
import { GatewaySettings } from "./gateway";
import { DEFAULT_ATTACHMENT_LIMIT_MB, MAX_ATTACHMENT_LIMIT_MB } from "./input";
import { SnykSettings, WizSettings } from "./security";
import { SonarSettings } from "./sonar";
import { StorageSettings } from "./storage";
import { TeamsSettings } from "./teams";
import { TokenSaverSettings } from "./token-saver";
import { UpdateMode } from "./updates";
import { DictationEngine } from "./voice-api";

/** `auto` lets CodeFactory pick the first ready provider (Claude, then Codex, then OpenCode). */
export const ProviderChoice = z.union([z.literal("auto"), ProviderId]);
export type ProviderChoice = z.infer<typeof ProviderChoice>;

const StudioModelSetting = z
  .object({
    provider: ProviderChoice.default("auto"),
    /** Null: the provider's small default. */
    model: z.string().nullable().default(null),
  })
  .prefault({});

/** Image engine choice (§12.5): `auto` picks Codex when logged in, `none` hides the tool. */
export const ImageEngineSetting = z.enum(["auto", "gemini", "openai", "none"]);
export type ImageEngineSetting = z.infer<typeof ImageEngineSetting>;

/**
 * What read-aloud speaks when a turn finishes (§11.3):
 * - `summary`: a spoken TL;DR of at most two short sentences from the utility model (§7.4),
 *   or the message's first sentence or two when the model can't produce one.
 * - `full`: the whole final message with code and markdown removed, no model call, capped at
 *   `READ_ALOUD_FULL_MAX_CHARS`.
 */
export const ReadAloudContent = z.enum(["summary", "full"]);
export type ReadAloudContent = z.infer<typeof ReadAloudContent>;

/** Hard cap on a spoken TL;DR, the model's output included (about 15 seconds of speech). */
export const READ_ALOUD_SUMMARY_MAX_CHARS = 220;
/** Safety cap on `full` read-aloud (roughly five minutes of speech). */
export const READ_ALOUD_FULL_MAX_CHARS = 5_000;

/**
 * Cut already-plain text to whole sentences within `maxChars`: as many leading sentences as fit,
 * or the first one cut at a word boundary with an ellipsis when even that is too long.
 */
export function speechExcerpt(plain: string, maxChars: number, maxSentences = Infinity): string {
  const text = plain.replace(/\s+/g, " ").trim();
  const sentences = text.split(/(?<=[.!?])\s+/);
  let out = "";
  for (const [i, sentence] of sentences.entries()) {
    if (i >= maxSentences) break;
    const next = out ? `${out} ${sentence}` : sentence;
    if (next.length > maxChars) break;
    out = next;
  }
  if (out) return out;
  const cut = text.slice(0, Math.max(0, maxChars - 3));
  const space = cut.lastIndexOf(" ");
  return `${(space > maxChars / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:-]+$/, "")}...`;
}

/** Per-project image generation override; unset fields fall back to the global settings. */
export const ImageGenerationOverride = z.object({
  engine: ImageEngineSetting.optional(),
  defaultSize: z.string().optional(),
  quality: z.enum(["auto", "low", "medium", "high"]).optional(),
  /** Images per day for this project (counted on its own, inside the global cap). */
  dailyCap: z.int().nonnegative().optional(),
});
export type ImageGenerationOverride = z.infer<typeof ImageGenerationOverride>;

/** Default provider/model/effort for one role. */
export const RoleDefaults = z.object({
  provider: ProviderChoice.default("auto"),
  model: z.string().nullable().default(null),
  effort: ReasoningEffort.nullable().default(null),
});
export type RoleDefaults = z.infer<typeof RoleDefaults>;

/** A model named by its provider and the provider's model id. */
export const ModelRef = z.object({
  provider: ProviderId,
  model: z.string().min(1),
});
export type ModelRef = z.infer<typeof ModelRef>;

/**
 * A model id the user added for a provider that doesn't list it (a new model, or one only
 * exposed through the provider's own config). The id is sent to the provider unchanged.
 */
export const CustomModel = z.object({
  id: z.string().trim().min(1).max(200),
  /** Shown instead of the id in the picker. */
  label: z.string().trim().min(1).max(100).optional(),
});
export type CustomModel = z.infer<typeof CustomModel>;

/** A provider's custom models: ids are unique. */
const CustomModelList = z
  .array(CustomModel)
  .refine((list) => new Set(list.map((m) => m.id)).size === list.length, {
    message: "Custom model ids must be unique",
  });

/**
 * User settings persisted in `<home>/settings.json` (non-secret; API keys live in the OS
 * keychain). Every field has a default, so `Settings.parse({})` yields a complete object and
 * older files keep working as fields are added.
 */
/**
 * How the runner keeps the agent processes (a Copilot or Claude Code CLI) of its sessions
 * in check. Every session holds one while it is open, also when it only waits for the next
 * message, so a runner that has been up for days would otherwise hold one per session it ever
 * ran. Pushed to the runner when it connects. A time of `0` turns that check off.
 */
export const ProviderProcessSettings = z.object({
  /**
   * Close the agent process of a session that has had no turn and no event for this long. The
   * session stays as it is and its next message reopens it through its resume token; a session
   * with no resume token yet is never closed this way.
   */
  idleReapMinutes: z.int().min(0).max(10_080).default(30),
  /**
   * Stop a turn that has emitted no event for this long and isn't waiting on the user: it is
   * interrupted as Stop does, and its agent process killed if that doesn't end the turn.
   */
  stuckTurnMinutes: z.int().min(0).max(10_080).default(30),
  /** How long a stuck turn gets to end after the interrupt before its agent process is killed. */
  killGraceSeconds: z.int().min(1).max(600).default(15),
  /**
   * Restart the local runner once it has been up 6 hours and nothing is running, queued or open
   * in a terminal (`apps/server/src/runner/idle-restart.ts`), through the same drain and restart
   * as Settings' Restart runner.
   */
  restartWhenIdle: z.boolean().default(true),
});
export type ProviderProcessSettings = z.infer<typeof ProviderProcessSettings>;

export const Settings = z.object({
  schemaVersion: z.literal(1).default(1),
  appearance: z
    .object({
      theme: z.enum(["system", "dark", "light"]).default("dark"),
    })
    .prefault({}),
  /** Default autonomy level (§11.2), overridable per project and session. */
  autonomy: z
    .object({
      default: AutonomyLevel.default("auto"),
    })
    .prefault({}),
  providers: z
    .object({
      orchestrator: RoleDefaults.prefault({}),
      pm: RoleDefaults.prefault({}),
      agent: RoleDefaults.prefault({}),
      /**
       * "Switch provider automatically when a limit is hit" (§8.1): when the orchestrator's or a
       * PM's turn fails because its provider reached its usage limit, the role moves to another
       * ready provider by itself, and back once the limit has reset. Agent sessions get provider
       * failover (`provider-failover.ts`): a rejected gateway key is read again and the session
       * continues; a limit, a gateway budget, a sign-in or a gateway that keeps failing hands the
       * session off between Claude and Copilot, and new sessions start on the one that works,
       * until the other works again. Off: the turn fails as any other, and agent sessions wait
       * for a limit's reset (`sessions.autoRetry`).
       */
      autoSwitchOnLimit: z.boolean().default(true),
    })
    .prefault({}),
  /** Small, cheap model for side jobs (§7.4). */
  utilityModel: z
    .object({
      provider: ProviderChoice.default("auto"),
      model: z.string().nullable().default(null),
      jobs: z
        .object({
          followups: z.boolean().default(true),
          /**
           * @deprecated Superseded by `voice.readAloud.content` (§11.3) and no longer read. Kept
           * so settings files written before it was replaced still load.
           */
          readAloudSummary: z.boolean().default(true),
          sessionTitles: z.boolean().default(true),
          noticeSummaries: z.boolean().default(true),
          /**
           * The "where it got to" summary in a handoff's brief (§9). Off, or without an answer,
           * the brief quotes the source's last reply instead.
           */
          handoffSummaries: z.boolean().default(true),
        })
        .prefault({}),
    })
    .prefault({}),
  /**
   * Who runs Product Studio's agent calls, by kind (`studio-models.ts`). `auto` is a stronger
   * model for judgement and the utility model for checking. A choice that can't answer falls back
   * to the utility model.
   */
  studioModels: z
    .object({ judgement: StudioModelSetting, checking: StudioModelSetting })
    .prefault({}),
  /** The model picker (§13). */
  models: z
    .object({
      /**
       * Starred models, listed in this order in the picker's Favourites section. Entries whose
       * model a provider no longer lists are kept (it may come back) but not shown.
       */
      favorites: z.array(ModelRef).default([]),
      /**
       * Model ids left out of the picker, by provider id. A hidden model that is still chosen
       * somewhere (a session, a default, an automation) keeps showing there.
       */
      hidden: z.record(ProviderId, z.array(z.string().min(1))).default({}),
      /**
       * Model ids added by the user, by provider id, merged into the picker after the models
       * the provider lists (a listed id wins). Their effort levels are those of the provider's
       * default model, or none when the provider has no effort levels.
       */
      custom: z.record(ProviderId, CustomModelList).default({}),
    })
    .prefault({}),
  /** Follow-up prompt chips (§7.5). */
  followups: z
    .object({
      enabled: z.boolean().default(true),
      /** Send immediately on click instead of filling the composer. */
      sendOnClick: z.boolean().default(false),
    })
    .prefault({}),
  /** Voice (§11.3). */
  voice: z
    .object({
      dictation: z
        .object({
          engine: DictationEngine.default("browser"),
          pushToTalkShortcut: z.string().nullable().default(null),
          /**
           * BCP 47 tag such as `en-US`; null is auto (the browser engine follows the browser
           * language, the server engines detect it). Selfvoice is English only and ignores it.
           */
          language: z.string().nullable().default(null),
          /**
           * Give Selfvoice a short hint before each clip: the project's name, its package's
           * dependencies and scripts, and everyday coding terms, so they come out spelled right.
           * Applies when dictating into a session or a new session of a project. Off: no hint.
           */
          projectWords: z.boolean().default(true),
        })
        .prefault({}),
      readAloud: z
        .object({
          enabled: z.boolean().default(false),
          engine: z.enum(["browser", "elevenlabs"]).default("browser"),
          voice: z.string().nullable().default(null),
          /** What gets read when a turn finishes (§11.3); see `ReadAloudContent`. */
          content: ReadAloudContent.default("summary"),
          /**
           * Start each message with who it's from ("Orchestrator", "<project> project manager",
           * "<project>, <session title>"), built from the session, never by a model.
           */
          announceSpeaker: z.boolean().default(true),
          onlyWhenUnfocused: z.boolean().default(false),
          quietHours: QuietHours.nullable().default(null),
        })
        .prefault({}),
    })
    .prefault({}),
  /** Image generation for every agent (§12.5). */
  imageGeneration: z
    .object({
      /** `auto`: Codex when logged in, else the first engine with a key; `none` hides the tool. */
      engine: ImageEngineSetting.default("auto"),
      defaultSize: z.string().default("1024x1024"),
      quality: z.enum(["auto", "low", "medium", "high"]).default("auto"),
      /** Images per day across all projects (0 turns generation off). */
      dailyCap: z.int().nonnegative().default(50),
      /** Overrides by project id. */
      projects: z.record(z.string(), ImageGenerationOverride).default({}),
    })
    .prefault({}),
  notifications: z
    .object({
      toasts: z.boolean().default(true),
      browser: z.boolean().default(false),
      /** A short chime when an agent is blocked on the user (an approval or a question). */
      sound: z.boolean().default(true),
      /**
       * Which inbox categories (`InboxItem.notify`) raise a toast and a desktop notification.
       * Approvals and questions always do while `toasts` / `browser` is on; switched-off
       * categories still land in the inbox. The factory looks after its own activity, so that
       * category is off by default.
       */
      categories: z
        .object({
          needs_you: z.boolean().default(true),
          failure: z.boolean().default(true),
          factory: z.boolean().default(false),
          automation: z.boolean().default(true),
        })
        .prefault({}),
    })
    .prefault({}),
  /** Global factory controls (§10.1). */
  factory: z
    .object({
      /** Stops every project's factory loop and all factory sessions. */
      killSwitch: z.boolean().default(false),
    })
    .prefault({}),
  /**
   * Worktree cleanup (§9). Archiving a session removes its worktree (unless it has uncommitted changes and isn't forced); with `cleanup` on,
   * worktrees of sessions inactive for `afterDays` are removed too, unless the session's pull
   * request is still open or the worktree has uncommitted changes.
   */
  worktrees: z
    .object({
      cleanup: z.boolean().default(true),
      afterDays: z.int().min(1).max(365).default(7),
      /**
       * Propose cleaning up finished worktrees when the disk they're on has less than this many
       * GB free (`DiskStatus.low`); 0 turns the size threshold off.
       */
      lowDiskFreeGb: z.number().min(0).max(10_000).default(20),
      /** The same, as a share of the disk (percent); 0 turns it off. Either threshold proposes. */
      lowDiskFreePercent: z.number().min(0).max(90).default(10),
    })
    .prefault({}),
  /**
   * What CodeFactory does by itself for agent sessions the user started (work started by a PM, the
   * orchestrator or an automation is followed up by the PM instead).
   */
  sessions: z
    .object({
      /**
       * Tell the session that owns a pull request when its checks fail, a reviewer requests
       * changes or it gets merge conflicts (once per head commit, at most a few rounds per PR).
       */
      prFeedback: z.boolean().default(true),
      /**
       * Continue an agent session by itself after a turn fails for a passing reason: an
       * overloaded API or dropped connection (after 20 s, 90 s and 5 min, then it gives up) or
       * a usage limit (a minute after it resets). Off: such a turn fails the session as before.
       */
      autoRetry: z.boolean().default(true),
      /**
       * Archive an agent session once its pull request merges or is closed (§9), when it isn't
       * working or waiting on the user; one mid-turn is archived when the turn ends. An
       * automation run's session that completes without a pull request is archived too. The
       * normal archive: uncommitted changes keep the worktree, and the branch, checkpoints and
       * transcript stay. Each PR archives its session once, so one the user unarchives stays.
       * The factory archives its own sessions by its rules (§10.1).
       */
      archiveOnMerge: z.boolean().default(true),
      /**
       * End "keep going until checks pass" early when the checks fail the same way two rounds in
       * a row, instead of using the rounds that are left (§9 Gates). A factory builder still gets
       * its one round on the next tier up. Off: only the round cap and a round that changed
       * nothing end the rounds.
       */
      stopOnRepeatedFailure: z.boolean().default(true),
      /**
       * Faster merges and overlap warnings: when a pull request of a project merges, an agent
       * session of that project that is in a turn and has edited a file the PR changed is told
       * so in that turn (never a new turn); and the factory reads its PRs under verification
       * from GitHub a few at a time instead of one by one. Off: neither happens.
       */
      mergeOverlap: z.boolean().default(true),
    })
    .prefault({}),
  /**
   * Files and images attached to a message in the app. Each is uploaded on its own and
   * streamed to disk, so the limit bounds disk use, not memory. The agent gets the stored
   * file's path: a larger limit lets bigger files reach its tools, it doesn't widen the
   * model's context.
   */
  attachments: z
    .object({
      /** Largest file, in MB (1024 × 1024 bytes), that one attachment may be. */
      maxFileMb: z.int().min(1).max(MAX_ATTACHMENT_LIMIT_MB).default(DEFAULT_ATTACHMENT_LIMIT_MB),
    })
    .prefault({}),
  /** The token saver note in agent system prompts (#602); see `TokenSaverSettings`. */
  tokenSaver: TokenSaverSettings.prefault({}),
  /** An optional company model gateway for agents (§7.6); off by default. */
  gateway: GatewaySettings.prefault({}),
  /** The SonarQube server CI details are read from (`docs/sonar.md`); off until an address is set. */
  sonar: SonarSettings.prefault({}),
  /** The Snyk organization security issues are read from (`docs/security-issues.md`); off until set. */
  snyk: SnykSettings.prefault({}),
  /** Microsoft Teams, read as a requirements source (`docs/teams-meeting-source.md`); off until set. */
  teams: TeamsSettings.prefault({}),
  /** The Wiz tenant security issues are read from (`docs/security-issues.md`); off until set. */
  wiz: WizSettings.prefault({}),
  /** The database cleanup (`docs/storage.md`); the daily one is off by default. */
  storage: StorageSettings.prefault({}),
  /** How long the runner keeps agent processes that do nothing; see `ProviderProcessSettings`. */
  providerProcesses: ProviderProcessSettings.prefault({}),
  /**
   * The sandbox kill switch (`docs/remote-runners.md` §5.2). On (the default), projects set to
   * Docker start each new agent session in a container. Off, every new session runs on this
   * machine, whatever its project says; the projects keep their choice for when it is on again,
   * and sessions already in containers stay there until archived.
   */
  sandboxes: z
    .object({
      enabled: z.boolean().default(true),
      /**
       * The HTTP proxy restricted sandboxes reach out through, as this machine sees it
       * (`http://127.0.0.1:3128`; loopback becomes `host.docker.internal` in containers). Null
       * (the default): this machine's `HTTPS_PROXY`, else on Windows `127.0.0.1:3128` when
       * something listens there (`docs/remote-runners.md` §5.2 "Corporate proxy"). No longer
       * shown in Settings, since the proxy is found by itself; a value saved before still wins,
       * so a machine that relied on it keeps working.
       */
      proxy: z.string().trim().max(500).nullable().default(null),
      /**
       * "Agents in sandboxes" (`sandbox-agents.ts`): Claude Code runs in containers through the
       * company's model gateway, found on this machine. Off (the default): only providers that
       * need no sign-in run in containers, as before.
       */
      agents: z.boolean().default(false),
      /**
       * "Keep sandboxes ready" (`sandbox-pool.ts`): CodeFactory keeps `SANDBOX_POOL_SIZE` sandboxes
       * started and idle, shaped like the last one a session used, so the next session skips the
       * container's start. Off (the default): every sandbox starts when its session does.
       */
      warmPool: z.boolean().default(false),
    })
    .prefault({}),
  /** Master switch; individual automations are still off by default (§10). */
  automations: z
    .object({
      enabled: z.boolean().default(true),
      /**
       * Tidy the inbox: a "Should I take this on?" decision closes once its issue is closed on
       * GitHub, and each project's Assistant gets `list_inbox_items` and `resolve_inbox_item` to
       * resolve stale triage decisions and informational messages of its project. Off: neither.
       */
      tidyInbox: z.boolean().default(true),
    })
    .prefault({}),
  /**
   * Update checks and one-click self-update (§16). Settings saved before `mode` existed had
   * `check: false` to turn checks off; that reads as `mode: "off"`.
   */
  updates: z.preprocess(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      !("mode" in value) &&
      (value as { check?: unknown }).check === false
        ? { mode: "off" }
        : value,
    z
      .object({
        mode: UpdateMode.default("notify"),
      })
      .prefault({}),
  ),
  /** First-run setup (§14): set once the user finishes the detection checklist. */
  setup: z
    .object({
      completed: z.boolean().default(false),
      completedAt: z.iso.datetime().nullable().default(null),
    })
    .prefault({}),
});
export type Settings = z.infer<typeof Settings>;
/** Settings as accepted on input: any subset, defaults fill the rest. */
export type SettingsInput = z.input<typeof Settings>;

/** Recursive partial used for `PATCH /api/settings`; validated by re-parsing the merged result. */
export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;
export type SettingsPatch = DeepPartial<Settings>;

/** Default settings. */
export function defaultSettings(): Settings {
  return Settings.parse({});
}
