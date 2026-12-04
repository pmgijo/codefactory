import { isSonarCloud } from "@codefactory/contracts";
import { CircleCheck, CircleDashed, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { SecretField, useSecrets } from "@/components/settings/secret-field";
import { SettingRow, SettingsSection, useSettings } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRecheckSonar, useSonarStatus } from "@/lib/sonar";
import { cn } from "@/lib/utils";

/** A text setting saved when you leave the field, not on every keystroke. */
function SonarText({
  label,
  value,
  placeholder,
  save,
}: {
  label: string;
  value: string;
  placeholder: string;
  save: (value: string) => void;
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
        if (next !== value) save(next);
      }}
    />
  );
}

/** Whether CodeFactory can reach Sonar with the token, with a button to check again. */
export function SonarConnectionStatus() {
  const { settings } = useSettings();
  const secrets = useSecrets();
  const hasToken = secrets.data?.keys.find((k) => k.key === "sonar.token")?.set ?? false;
  // Checked again whenever the address, organization or token changes.
  const status = useSonarStatus(`${settings.sonar.url}|${settings.sonar.organization}|${hasToken}`);
  const recheck = useRecheckSonar();
  const s = status.data;
  const state = s?.state ?? "unconfigured";
  return (
    <div
      className="flex items-center gap-3 px-3.5 py-3"
      data-testid="sonar-status"
      data-state={state}
    >
      {state === "connected" ? (
        <CircleCheck className="size-4 shrink-0 text-status-done" />
      ) : state === "error" ? (
        <TriangleAlert className="size-4 shrink-0 text-status-failed" />
      ) : (
        <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1 text-xs">
        <div className="font-medium">
          {status.isLoading
            ? "Checking the connection…"
            : state === "connected"
              ? "Connected to Sonar"
              : state === "error"
                ? "Sonar couldn't be read"
                : "Not set up"}
        </div>
        <div className="truncate text-muted-foreground">
          {state === "connected"
            ? [s?.user && `As ${s.user}`, s?.version && `version ${s.version}`]
                .filter(Boolean)
                .join(" · ") || s?.url
            : state === "error"
              ? s?.error
              : !settings.sonar.url
                ? "Enter the server's address and a token below."
                : "Add a token below."}
        </div>
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={status.isFetching}
        onClick={recheck}
        aria-label="Check the Sonar connection again"
      >
        <RefreshCw className={cn(status.isFetching && "motion-safe:animate-spin")} /> Check
      </Button>
    </div>
  );
}

/**
 * Settings › SonarQube (`docs/sonar.md`): the Sonar server CodeFactory reads quality gate details
 * from, for every project. The token goes to the OS keychain and never to agents or the browser.
 */
export function SonarConnectionSettings() {
  const { settings, update } = useSettings();
  const recheck = useRecheckSonar();
  const sonar = settings.sonar;
  const cloud = isSonarCloud(sonar.url);
  return (
    <SettingsSection
      title="SonarQube"
      description="When a Sonar check fails on a pull request, CodeFactory reads the quality gate, issues and hotspots from your Sonar server, shows them in the PR panel and gives them to the agent that owns the pull request. Read-only: nothing is changed in Sonar. Link each project's Sonar keys in its Settings."
    >
      <SonarConnectionStatus />
      <SettingRow
        label="Server address"
        help="Your SonarQube server, such as https://sonar.acme.com, or https://sonarcloud.io."
      >
        <SonarText
          label="Sonar server address"
          value={sonar.url}
          placeholder="https://sonar.acme.com"
          save={(url) => update({ sonar: { url } })}
        />
      </SettingRow>
      {cloud && (
        <SettingRow label="Organization" help="Your SonarCloud organization's key.">
          <SonarText
            label="SonarCloud organization"
            value={sonar.organization}
            placeholder="acme"
            save={(organization) => update({ sonar: { organization } })}
          />
        </SettingRow>
      )}
      <SettingRow
        label="Token"
        help="Paste the raw user token from My Account › Security in Sonar, not a Base64-encoded value. It must be able to browse your projects. Kept in the OS keychain; agents never see it."
      >
        <SecretField secret="sonar.token" label="Sonar token" onChange={recheck} />
      </SettingRow>
    </SettingsSection>
  );
}
