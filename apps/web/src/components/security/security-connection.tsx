import {
  SECURITY_SOURCE_NAMES,
  type SecurityConnection,
  type SecuritySource,
  type SnykRegion,
  WIZ_AUTH_URL,
} from "@codefactory/contracts";
import { CircleCheck, CircleDashed, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { SecretField, useSecrets } from "@/components/settings/secret-field";
import {
  Segmented,
  SettingRow,
  SettingsSection,
  useSettings,
} from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRecheckSecurity, useSecurityStatus } from "@/lib/security";
import { cn } from "@/lib/utils";

/** A text setting saved when you leave the field, not on every keystroke. */
function TextSetting({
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

const HINTS: Record<SecuritySource, string> = {
  snyk: "Enter the organization ID and a token below.",
  wiz: "Enter the API endpoint, client ID and client secret below.",
  sonar: "Set up SonarQube in its own section of Settings.",
};

/** Whether CodeFactory can read one source, with a button to check again. */
function ConnectionStatus({
  source,
  status,
  loading,
  fetching,
  recheck,
}: {
  source: SecuritySource;
  status: SecurityConnection | undefined;
  loading: boolean;
  fetching: boolean;
  recheck: () => void;
}) {
  const name = SECURITY_SOURCE_NAMES[source];
  const state = status?.state ?? "unconfigured";
  return (
    <div
      className="flex items-center gap-3 px-3.5 py-3"
      data-testid={`${source}-status`}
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
          {loading
            ? "Checking the connection…"
            : state === "connected"
              ? `Connected to ${name}`
              : state === "error"
                ? `${name} couldn't be read`
                : "Not set up"}
        </div>
        <div className="truncate text-muted-foreground">
          {state === "connected"
            ? status?.user
              ? `As ${status.user}`
              : null
            : state === "error"
              ? status?.error
              : HINTS[source]}
        </div>
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={fetching}
        onClick={recheck}
        aria-label={`Check the ${name} connection again`}
      >
        <RefreshCw className={cn(fetching && "motion-safe:animate-spin")} /> Check
      </Button>
    </div>
  );
}

/**
 * Settings › Snyk & Wiz (`docs/security-issues.md`): the company's Snyk organization and Wiz
 * tenant CodeFactory reads open security issues from, for every project. The token and the client
 * secret go to the OS keychain and never to agents or the browser.
 */
export function SecurityConnectionSettings() {
  const { settings, update } = useSettings();
  const secrets = useSecrets();
  const recheck = useRecheckSecurity();
  const has = (key: string) => secrets.data?.keys.find((k) => k.key === key)?.set ?? false;
  const { snyk, wiz } = settings;
  // Checked again whenever a setting or secret changes.
  const status = useSecurityStatus(
    JSON.stringify([snyk, wiz, has("snyk.token"), has("wiz.clientSecret")]),
  );
  const of = (source: SecuritySource) => status.data?.connections.find((c) => c.source === source);
  const common = {
    loading: status.isLoading,
    fetching: status.isFetching,
    recheck,
  };
  return (
    <div className="space-y-8">
      <SettingsSection
        title="Snyk"
        description="CodeFactory lists the open issues your Snyk organization reports for each linked project (vulnerable dependencies, code, secrets and infrastructure as code), and can start a session that fixes the ones you pick, or an automation that fixes them on a schedule. Read-only: nothing is changed in Snyk. Link each project's Snyk targets in its Settings."
      >
        <ConnectionStatus source="snyk" status={of("snyk")} {...common} />
        <SettingRow label="Region" help="The Snyk region your organization is hosted in.">
          <Segmented<SnykRegion>
            value={snyk.region}
            onChange={(region) => update({ snyk: { region } })}
            options={[
              { value: "us", label: "US" },
              { value: "us2", label: "US 2" },
              { value: "eu", label: "EU" },
              { value: "au", label: "AU" },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Organization ID"
          help="In Snyk, under the organization's Settings › General."
        >
          <TextSetting
            label="Snyk organization ID"
            value={snyk.orgId}
            placeholder="3f9c0a52-6a7e-4d2b-9a43-0f8e6c1d2b7a"
            save={(orgId) => update({ snyk: { orgId } })}
          />
        </SettingRow>
        <SettingRow
          label="Token"
          help="A service account token with the Org Collaborator role (or one that can view projects and issues). Kept in the OS keychain; agents never see it."
        >
          <SecretField secret="snyk.token" label="Snyk token" onChange={recheck} />
        </SettingRow>
      </SettingsSection>
      <SettingsSection
        title="Wiz"
        description="CodeFactory lists the open Wiz Code findings on each linked repository's default branch (vulnerable libraries and weaknesses in the code), and can start a session that fixes them. Read-only: nothing is changed in Wiz. Link each project's repository in its Settings."
      >
        <ConnectionStatus source="wiz" status={of("wiz")} {...common} />
        <SettingRow
          label="API endpoint"
          help="Your tenant's GraphQL endpoint, from Wiz › User settings › Tenant, such as https://api.us17.app.wiz.io/graphql."
        >
          <TextSetting
            label="Wiz API endpoint"
            value={wiz.apiUrl}
            placeholder="https://api.us17.app.wiz.io/graphql"
            save={(apiUrl) => update({ wiz: { apiUrl } })}
          />
        </SettingRow>
        <SettingRow
          label="Token endpoint"
          help="Where the service account signs in. Change it only for a government tenant."
        >
          <TextSetting
            label="Wiz token endpoint"
            value={wiz.authUrl}
            placeholder={WIZ_AUTH_URL}
            save={(authUrl) => update({ wiz: { authUrl: authUrl || WIZ_AUTH_URL } })}
          />
        </SettingRow>
        <SettingRow
          label="Client ID"
          help="A service account (Wiz › Settings › Service Accounts) with the read:vulnerabilities scope."
        >
          <TextSetting
            label="Wiz client ID"
            value={wiz.clientId}
            placeholder="abcdefghijklmnopqrstuvwxyz"
            save={(clientId) => update({ wiz: { clientId } })}
          />
        </SettingRow>
        <SettingRow
          label="Client secret"
          help="The service account's secret. Kept in the OS keychain; agents never see it."
        >
          <SecretField secret="wiz.clientSecret" label="Wiz client secret" onChange={recheck} />
        </SettingRow>
      </SettingsSection>
    </div>
  );
}
