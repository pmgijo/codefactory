import type { GatewaySettings as GatewayValues } from "@codefactory/contracts";
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SecretField, useSecrets } from "./secret-field";
import { SettingRow, SettingsSection, useSettings } from "./settings-ui";

type TextField = "url" | "providerSlug" | "model";

/** A text setting that is saved when you leave the field, not on every keystroke. */
function GatewayText({
  field,
  label,
  value,
  placeholder,
  save,
}: {
  field: TextField;
  label: string;
  value: string;
  placeholder: string;
  save: (field: TextField, value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Input
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      className="h-8 w-80 font-mono text-xs"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = draft.trim();
        if (next !== value) save(field, next);
      }}
    />
  );
}

/** What the gateway is doing now, so a half-filled form never looks like it works. */
export function gatewayStatusText(
  gateway: Pick<GatewayValues, "enabled" | "url">,
  hasKey: boolean,
): string {
  if (!gateway.enabled) return "Off: every model call goes to its own service.";
  if (!gateway.url) return "Enter the gateway address to use it.";
  if (!hasKey) return "Add the gateway API key to use it.";
  return "On: the utility model's side jobs go through the gateway.";
}

/**
 * Settings › Models & providers: an optional company model gateway (§7.6), today Portkey. Off by default,
 * and everything works the same without it. The API key goes to the OS keychain, never into
 * `settings.json`. Applies to calls made after the change.
 */
export function GatewaySettings() {
  const { settings, update } = useSettings();
  const gateway = settings.gateway;
  const secrets = useSecrets();
  const hasKey = secrets.data?.keys.find((k) => k.key === "gateway.apiKey")?.set ?? false;
  const save = (field: TextField, value: string) => update({ gateway: { [field]: value } });
  return (
    <SettingsSection
      title="Model gateway"
      description="Send the utility model's side jobs (titles, follow-ups, summaries) through your company's Portkey gateway. Leave it off outside the company network. Claude Code agent sessions use it too, ahead of any address or key in ~/.claude/settings.json. Copilot uses its own sign-in."
    >
      <SettingRow label="Use a gateway" help={gatewayStatusText(gateway, hasKey)}>
        <Switch
          aria-label="Use a model gateway"
          checked={gateway.enabled}
          onCheckedChange={(enabled) => update({ gateway: { enabled } })}
        />
      </SettingRow>
      <SettingRow
        label="Gateway address"
        help="Your Portkey address, such as https://api.portkey.ai or the one your company hosts. A trailing /v1 is fine."
      >
        <GatewayText
          field="url"
          label="Gateway address"
          value={gateway.url}
          placeholder="https://api.portkey.ai"
          save={save}
        />
      </SettingRow>
      <SettingRow
        label="API key"
        help="Your Portkey API key. Kept in the OS keychain; agents get it as an environment variable when a session starts."
      >
        <SecretField secret="gateway.apiKey" label="Gateway API key" />
      </SettingRow>
      <SettingRow
        label="Provider slug"
        help="Which provider Portkey should use, as named in its Model Catalog, such as @anthropic-prod. Leave empty for your key's default."
      >
        <GatewayText
          field="providerSlug"
          label="Gateway provider slug"
          value={gateway.providerSlug}
          placeholder="@anthropic-prod"
          save={save}
        />
      </SettingRow>
      <SettingRow
        label="Model"
        help="The model as the gateway names it. Needed when your gateway's model ids differ from the agents' own. Empty keeps each agent's default."
      >
        <GatewayText
          field="model"
          label="Gateway model"
          value={gateway.model}
          placeholder="claude-sonnet-4-20250514"
          save={save}
        />
      </SettingRow>
      <div className="px-4 py-3.5 text-2xs text-muted-foreground" data-testid="gateway-scope">
        <p>
          Goes through the gateway: the utility model's side jobs, and Claude Code agent sessions.
        </p>
        <p>Its address and key win over any in your ~/.claude/settings.json.</p>
        <p>Uses its own sign-in: GitHub Copilot.</p>
        <p>
          When the gateway's budget runs out or it refuses the key, side jobs move to GitHub
          Copilot, and so does Claude's work while "Switch provider automatically when a limit is
          hit" is on.
        </p>
      </div>
    </SettingsSection>
  );
}
