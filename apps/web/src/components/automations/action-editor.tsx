import {
  type AutomationAction,
  SECURITY_CLAIM_DAYS,
  SECURITY_FIX_MAX,
  type SecuritySeverity,
  type SecuritySource,
  type TriagePolicy,
} from "@codefactory/contracts";
import { Bot, Filter, MessageSquare, ShieldAlert } from "lucide-react";
import { ModelPicker } from "@/components/composer/model-picker/model-picker";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useSnapshotData } from "@/lib/queries";
import { Segmented } from "./form-bits";

/** The actions whose runs start an agent session, with its provider, model and permissions. */
export type SessionAction = Extract<
  AutomationAction,
  { type: "start_session" | "fix_security_issues" }
>;

/** The provider a session action runs on: its own, else the agent default, else the first. */
export function useSessionProvider(action: SessionAction) {
  const providers = useSnapshotData((s) => s.runner.providers, []);
  const fallback = useSnapshotData((s) => s.settings.providers.agent.provider, null);
  const known = (id: string | null | undefined) =>
    id && providers.some((p) => p.id === id) ? id : null;
  const providerId = action.provider ?? known(fallback) ?? providers[0]?.id ?? null;
  return { providers, provider: providers.find((p) => p.id === providerId) };
}

/** The unified provider, model and effort picker for the sessions a run starts. */
export function AgentPicker<A extends SessionAction>({
  action,
  onChange,
  disabled,
}: {
  action: A;
  onChange: (a: A) => void;
  disabled?: boolean;
}) {
  const { providers, provider } = useSessionProvider(action);
  const custom = Boolean(action.provider || action.model || action.effort);
  return (
    <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-border px-1 py-0.5">
      {provider ? (
        <ModelPicker
          providers={providers}
          value={{
            provider: provider.id,
            model: action.model ?? null,
            effort: action.effort ?? null,
          }}
          disabled={disabled}
          onChange={(next) =>
            onChange({
              ...action,
              provider: next.provider,
              model: next.model ?? undefined,
              effort: next.effort ?? undefined,
            })
          }
        />
      ) : (
        <span className="px-2 text-xs text-muted-foreground">
          {action.provider ?? "Default provider"} (not connected)
        </span>
      )}
      {custom && !disabled && (
        <button
          type="button"
          className="ml-auto px-2 text-3xs text-muted-foreground hover:text-foreground"
          onClick={() =>
            onChange({ ...action, provider: undefined, model: undefined, effort: undefined })
          }
        >
          Use the default agent
        </button>
      )}
    </div>
  );
}

/** How triage applies its decision: comment, close rejected issues, start ready ones. */
export function TriagePolicyFields({
  policy,
  onChange,
  disabled,
}: {
  policy: Partial<TriagePolicy> | undefined;
  onChange: (p: Partial<TriagePolicy>) => void;
  disabled?: boolean;
}) {
  const rows: { key: "comment" | "closeRejected" | "autoStart"; label: string; on: boolean }[] = [
    {
      key: "comment",
      label: "Comment on the issue with the decision",
      on: policy?.comment ?? true,
    },
    {
      key: "closeRejected",
      label: "Close duplicates and out-of-scope issues",
      on: policy?.closeRejected ?? false,
    },
    {
      key: "autoStart",
      label: "Start a session for ready issues without asking",
      on: policy?.autoStart ?? false,
    },
  ];
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-2.5 text-xs">
          <Switch
            size="sm"
            checked={r.on}
            disabled={disabled}
            aria-label={r.label}
            onCheckedChange={(v) => onChange({ ...policy, [r.key]: v })}
          />
          {r.label}
        </div>
      ))}
      <p className="text-3xs text-muted-foreground">
        Without auto-start (and always in manual projects) ready issues become a "Should I take this
        on?" decision in your inbox.
      </p>
    </div>
  );
}

/** Which security issues a fix run takes on: sources, lowest severity, how many at most. */
export function SecurityFixFields({
  action,
  onChange,
  disabled,
}: {
  action: Extract<AutomationAction, { type: "fix_security_issues" }>;
  onChange: (a: Extract<AutomationAction, { type: "fix_security_issues" }>) => void;
  disabled?: boolean;
}) {
  const sources: { id: SecuritySource; label: string }[] = [
    { id: "snyk", label: "Snyk" },
    { id: "wiz", label: "Wiz" },
    { id: "sonar", label: "SonarQube" },
  ];
  const all = action.sources.length === 0;
  const toggle = (id: SecuritySource, on: boolean) => {
    const current = all ? sources.map((s) => s.id) : action.sources;
    const next = on ? [...new Set([...current, id])] : current.filter((s) => s !== id);
    // All ticked (or none left) reads every linked source.
    onChange({
      ...action,
      sources: next.length === sources.length || next.length === 0 ? [] : next,
    });
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <span className="font-medium">Read from</span>
        {sources.map((s) => (
          <label key={s.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              disabled={disabled}
              checked={all || action.sources.includes(s.id)}
              onChange={(e) => toggle(s.id, e.target.checked)}
            />
            {s.label}
          </label>
        ))}
        <span className="text-3xs text-muted-foreground">(whichever the project is linked to)</span>
      </div>
      <Segmented<SecuritySeverity>
        label="Fix issues of severity"
        value={action.minSeverity}
        disabled={disabled}
        onChange={(minSeverity) => onChange({ ...action, minSeverity })}
        options={[
          { id: "critical", label: "Critical" },
          { id: "high", label: "High and above" },
          { id: "medium", label: "Medium and above" },
          { id: "low", label: "All" },
        ]}
      />
      <div className="flex items-center gap-2 text-xs">
        At most
        <Input
          type="number"
          min={1}
          max={SECURITY_FIX_MAX}
          aria-label="Most issues per run"
          value={action.maxFindings}
          disabled={disabled}
          onChange={(e) => {
            const n = Math.round(Number(e.target.value));
            if (n >= 1 && n <= SECURITY_FIX_MAX) onChange({ ...action, maxFindings: n });
          }}
          className="h-8 w-16 text-xs"
        />
        issues per run, in one session and pull request.
      </div>
      <p className="text-3xs text-muted-foreground">
        Each run reads the project's open issues (link the sources in the project's Settings) and
        takes the next batch: the most severe first, keeping a package's or a file's issues
        together. Issues an earlier run handed to a session are left out for {SECURITY_CLAIM_DAYS}{" "}
        days, while its pull request waits to be merged and scanned. With nothing left at this
        severity, the run ends without starting a session.
      </p>
    </div>
  );
}

/** The text of an action: the prompt, the PM message or the extra triage guidance. */
export function actionText(action: AutomationAction): string {
  if (action.type === "start_session") return action.prompt;
  if (action.type === "message_pm") return action.message;
  return action.instructions ?? "";
}

/** The action with new text. */
export function withActionText(action: AutomationAction, text: string): AutomationAction {
  if (action.type === "start_session") return { ...action, prompt: text };
  if (action.type === "message_pm") return { ...action, message: text };
  if (action.type === "fix_security_issues") return { ...action, instructions: text || undefined };
  return { ...action, instructions: text || undefined };
}

/** What a run does: start an agent session (default), message the PM, or triage the issue. */
export function ActionKindPicker({
  action,
  onChange,
  disabled,
}: {
  action: AutomationAction;
  onChange: (a: AutomationAction) => void;
  disabled?: boolean;
}) {
  const switchTo = (type: AutomationAction["type"]) => {
    if (type === action.type) return;
    const text = actionText(action);
    if (type === "start_session") onChange({ type, prompt: text });
    else if (type === "message_pm") onChange({ type, message: text });
    else if (type === "fix_security_issues") {
      onChange({
        type,
        sources: [],
        minSeverity: "high",
        maxFindings: 10,
        instructions: text || undefined,
      });
    } else onChange({ type, instructions: text || undefined });
  };
  return (
    <Segmented
      label="What it does"
      value={action.type}
      disabled={disabled}
      onChange={switchTo}
      options={[
        { id: "start_session", label: "Start an agent session", icon: <Bot /> },
        { id: "message_pm", label: "Message the Assistant", icon: <MessageSquare /> },
        { id: "triage", label: "Triage the issue", icon: <Filter /> },
        { id: "fix_security_issues", label: "Fix security issues", icon: <ShieldAlert /> },
      ]}
    />
  );
}
