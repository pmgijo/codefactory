import type { GatewaySettings as GatewayValues } from "@codefactory/contracts";
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useSnapshotData } from "@/lib/queries";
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
  if (!gateway.enabled) return "Off: agents talk to their own services.";
  if (!gateway.url) return "Enter the gateway address to use it.";
  if (!hasKey) return "Add the gateway API key to use it.";
  return "On: new sessions of the agents below go through the gateway.";
}

/**
 * Settings › Providers: an optional company model gateway (§7.6), today Portkey. Off by default,
 * and everything works the same without it. The API key goes to the OS keychain, never into
 * `settings.json`. Applies to sessions started after the change.
 */
export function GatewaySettings() {
  const { settings, update } = useSettings();
  const gateway = settings.gateway;
  const secrets = useSecrets();
  const hasKey = secrets.data?.keys.find((k) => k.key === "gateway.apiKey")?.set ?? false;
  const providers = useSnapshotData((s) => s.runner.providers, []);
  const supported = providers.filter((p) => p.capabilities.gateway);
  const others = providers.filter((p) => !p.capabilities.gateway);
  const save = (field: TextField, value: string) => update({ gateway: { [field]: value } });
  return (
    <SettingsSection
      title="Model gateway"
      description="Send agents' model calls through your company's Portkey gateway instead of straight to their providers. Leave it off outside the company network."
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
      {providers.length > 0 && (
        <div className="px-4 py-3.5 text-2xs text-muted-foreground" data-testid="gateway-providers">
          {supported.length > 0 && (
            <p>Goes through the gateway: {supported.map((p) => p.displayName).join(", ")}.</p>
          )}
          {others.length > 0 && (
            <p>Always uses its own service: {others.map((p) => p.displayName).join(", ")}.</p>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
